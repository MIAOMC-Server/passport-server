import { ProfileStatus, UserGlobalRole, UserStatus } from '@generated/prisma/enums'
import { buildCacheKey, CacheRedisKey } from '@passport-types/cache.type'
import { cache } from '@repo/cache.repo'
import { AuditService } from '@service/audit.service'
import { revokeAllIntrospectsForUser } from '@service/introspect.service'
import { PassportGuard } from '@service/passportguard.service'
import { findProfileWithPlayer } from '@service/profile.service'
import { findUser } from '@service/user.service'
import { currentTimestamp, generateHex, structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { appConfig } from '@util/getConfig.util'
import { lockOperation, unlockOperation } from '@util/lock.util'
import { logger } from '@util/logger.util'
import { randomUUID } from 'crypto'

const SESSION_EXPIRE_SECONDS = (appConfig('SESSION_EXPIRE_DAYS', 'number', 30) as number) * 24 * 3600
const SESSION_ROTATE_SECONDS = (appConfig('SESSION_ROTATE_DAYS', 'number', 14) as number) * 24 * 3600

const SessionCacheKey = {
    sessionToken: (token: string) => buildCacheKey('session.data', { token }),
    userSessionMapping: (userId: string) => buildCacheKey('user.sessions', { userId })
}

export interface SessionData {
    userId: string
    username: string
    globalRole: UserGlobalRole
    isPrimary: boolean
    createdAt: number
    expiredAt: number
    isRotate: boolean
    rotatedAt: number | null
    currentProfile?: {
        profileId: string
        isPrimary?: boolean
        associatedPlayer?: {
            playerId: string
            playerName: string
            playerRole: string
        }
    }
}

export const createSession = async (
    identifier: 'id' | 'username' | 'email',
    value: string,
    isPrimary: boolean,
    profileId?: string
) => {
    logger.debug('service/session', 'Creating session', { identifier, value, isPrimary, profileId })

    let lockKey: CacheRedisKey<'lock'> | null = null
    let lockToken: string | null = null
    let lockAcquired = false

    try {
        const findUserResult = await findUser(identifier, value)
        if (!findUserResult.status || !findUserResult.data) {
            return structuredReturn(
                false,
                findUserResult.code || 500,
                findUserResult.message || 'Failed to find user for session creation'
            )
        }

        if (findUserResult.data.status !== UserStatus.active) {
            return structuredReturn(false, 403, `Account is ${findUserResult.data.status}`)
        }

        const userId = findUserResult.data.id
        lockKey = buildCacheKey('session.create.lock', { userId })
        lockToken = randomUUID()

        const lockResult = await lockOperation(
            lockKey,
            lockToken,
            60,
            'Too many session creation attempts, please try again later'
        )
        if (!lockResult.status) return lockResult
        lockAcquired = true

        const current = currentTimestamp()

        const user = findUserResult.data
        let currentProfileData: SessionData['currentProfile'] | undefined = undefined
        if (profileId) {
            const findProfileResult = await findProfileWithPlayer(profileId)
            if (!findProfileResult.status || !findProfileResult.data) {
                return structuredReturn(
                    false,
                    findProfileResult.code || 500,
                    findProfileResult.message || 'Failed to find profile for session creation'
                )
            }
            if (findProfileResult.data.status !== ProfileStatus.active) {
                return structuredReturn(false, 403, `Profile is ${findProfileResult.data.status}`)
            }
            if (findProfileResult.data.userId !== userId) {
                // 攻击行为：使用 guard 对该 IP 进行计数，触发暴力攻击防护机制
                PassportGuard.count('session.generate.failed')

                return structuredReturn(
                    false,
                    403,
                    'The specified profile does not belong to the user associated with this session'
                )
            }

            // 一般情况下 Profile 必然关联 Player，数据一致性检查已在 profile 侧统一处理
            currentProfileData = {
                profileId: findProfileResult.data.id,
                isPrimary: findProfileResult.data.isPrimary,
                ...(findProfileResult.data.player && {
                    associatedPlayer: {
                        playerId: findProfileResult.data.player.id,
                        playerName: findProfileResult.data.player.playerName,
                        playerRole: findProfileResult.data.player.role
                    }
                })
            }
        }

        const sessionData: SessionData = {
            userId: user.id,
            username: user.username,
            globalRole: user.globalRole,
            isPrimary,
            createdAt: current,
            expiredAt: current + SESSION_EXPIRE_SECONDS,
            isRotate: false,
            rotatedAt: null,
            ...(currentProfileData && { currentProfile: currentProfileData })
        }

        for (let attempts = 0; attempts < 32; attempts++) {
            const { status, data: token } = generateHex(128)
            if (!status || !token) return structuredReturn(false, 500, 'Failed to generate session token')

            const sessionCacheKey = SessionCacheKey.sessionToken(token)

            const insertResult = await cache.insertCache(sessionCacheKey, sessionData, SESSION_EXPIRE_SECONDS, true)

            // 如果插入失败，可能是因为生成的 token 已经存在（虽然概率极低），继续尝试生成新的 token
            if (!insertResult) continue

            const sessionMappingCacheKey = SessionCacheKey.userSessionMapping(userId)
            const setAddResult = await cache.setAdd(sessionMappingCacheKey, token, SESSION_EXPIRE_SECONDS)

            if (!setAddResult) {
                // setAdd 失败时回滚已插入的 session token
                await cache.removeCache(sessionCacheKey)
                continue
            }

            // TODO：异步清理老旧的 Session Token 还有别忘记 Introspect Token
            return structuredReturn(true, 200, 'Session created successfully', {
                token,
                tokenData: sessionData,
                expiredAt: sessionData.expiredAt
            })
        }

        // 审计操作 错误日志
        AuditService.recordAudit({
            action: 'system.process.error',
            details: {
                type: 'dataInconsistency',
                scope: 'service/session.createSession',
                errorMessage: 'Failed to create unique session token after multiple attempts',
                context: { userId, profileId: profileId || null }
            },
            userId,
            profileId
        })
        // 如果尝试多次后仍然无法生成唯一的 token，返回错误
        return structuredReturn(false, 500, 'Failed to create session after multiple attempts, please try again')
    } catch (err) {
        return serviceErrorHandler(err, 'service/session', 'Error creating session')
    } finally {
        if (lockKey && lockToken && lockAcquired) {
            await unlockOperation(lockKey, lockToken)
        }
    }
}

export const findSession = async (sessionToken: string) => {
    logger.debug('service/session', 'Finding session', { sessionToken })

    try {
        const current = currentTimestamp()
        const sessionCacheKey = SessionCacheKey.sessionToken(sessionToken)
        const findResult = await cache.readCache<SessionData>(sessionCacheKey)

        if (!findResult) return structuredReturn(false, 404, 'Session not found')

        if (findResult.expiredAt < current) return structuredReturn(false, 401, 'Session has expired')

        // 检查 session token 是否在用户的 session 映射中，防止孤儿 session
        const sessionMappingCacheKey = SessionCacheKey.userSessionMapping(findResult.userId)
        const isInMapping = await cache.setIsMember(sessionMappingCacheKey, sessionToken)
        if (!isInMapping) {
            if (isInMapping === 500) {
                return structuredReturn(false, 500, 'Failed to verify session mapping')
            }
            await cache.removeCache(sessionCacheKey)
            return structuredReturn(false, 404, 'Session not found')
        }

        let isNeedRotate = false
        // 如果 Session 剩余有效期不足轮换周期，标记需要轮换
        if (findResult.expiredAt - current < SESSION_ROTATE_SECONDS) isNeedRotate = true

        return structuredReturn(true, 200, 'Session found successfully', { ...findResult, needRotate: isNeedRotate })
    } catch (err) {
        return serviceErrorHandler(err, 'service/session', 'Error finding session')
    }
}

export const revokeSession = async (sessionToken: string) => {
    logger.debug('service/session', 'Revoking session', { sessionToken })

    try {
        const findResult = await findSession(sessionToken)
        if (!findResult.status || !findResult.data) {
            return structuredReturn(
                false,
                findResult.code || 500,
                findResult.message || 'Failed to find session for revocation'
            )
        }

        const userId = findResult.data.userId
        const revokeResult = await cache.removeCache(SessionCacheKey.sessionToken(sessionToken))
        if (!revokeResult) return structuredReturn(false, 500, 'Failed to revoke session')

        // 从用户的 session 映射中移除该 token
        const sessionMappingCacheKey = SessionCacheKey.userSessionMapping(userId)
        await cache.setRemove(sessionMappingCacheKey, sessionToken)

        return structuredReturn(true, 200, 'Session revoked successfully')
    } catch (err) {
        return serviceErrorHandler(err, 'service/session', 'Error revoking session')
    }
}

export const revokeAllSessionsForUser = async (userId: string) => {
    logger.debug('service/session', 'Revoking all sessions for user', { userId })

    try {
        const userSessionMappingKey = SessionCacheKey.userSessionMapping(userId)
        const sessionTokens = await cache.setMembers(userSessionMappingKey)
        if (!sessionTokens || sessionTokens.length === 0)
            return structuredReturn(true, 200, 'No sessions to revoke for user')

        const revokePromises = sessionTokens.map((token) => cache.removeCache(SessionCacheKey.sessionToken(token)))
        const revokeResults = await Promise.all(revokePromises)
        const revokedCount = revokeResults.filter(Boolean).length

        await cache.removeCache(userSessionMappingKey)

        // 同步撤销该用户所有 introspect token
        await revokeAllIntrospectsForUser(userId)

        // 审计操作 user.account.revokeAllSessions
        AuditService.recordAudit({
            action: 'user.account.revokeAllSessions',
            details: { userId, revoked: { success: revokedCount, failed: sessionTokens.length - revokedCount } },
            userId
        })

        return structuredReturn(true, 200, 'All sessions for user revoked successfully', {
            revoked: revokedCount,
            failed: sessionTokens.length - revokedCount
        })
    } catch (err) {
        return serviceErrorHandler(err, 'service/session', 'Error revoking all sessions for user')
    }
}

export const rotateSession = async (sessionToken: string) => {
    logger.debug('service/session', 'Rotating session', { sessionToken })

    const lockKey = buildCacheKey('session.rotate.lock', { token: sessionToken })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        30,
        'Session rotation is already in progress. Please wait.'
    )
    if (!lockResult.status) return lockResult

    try {
        const findResult = await findSession(sessionToken)
        if (!findResult.status || !findResult.data) {
            return structuredReturn(
                false,
                findResult.code || 500,
                findResult.message || 'Failed to find session for rotation'
            )
        }

        const sessionData = findResult.data

        if (sessionData.createdAt + SESSION_ROTATE_SECONDS > currentTimestamp()) {
            return structuredReturn(false, 400, 'Session does not meet rotation requirements')
        }

        if (sessionData.isRotate) {
            // 审计操作
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.session.rotateSessionRepeatedly',
                details: { userId: sessionData.userId }
            })

            // 轮换过的 Session 不允许再次轮换，使用 Guard 计数操作
            void PassportGuard.count('session.rotate')

            return structuredReturn(false, 400, 'Session has already been rotated once and cannot be rotated again')
        }

        // 轮换逻辑开始

        // 第一步：创建一个新的 Session
        const createResult = await createSession(
            'id',
            sessionData.userId,
            sessionData.isPrimary,
            sessionData.currentProfile?.profileId
        )
        if (!createResult.status || !createResult.data)
            return structuredReturn(
                false,
                createResult.code || 500,
                createResult.message || 'Failed to create new session during rotation'
            )

        const newSessionData = createResult.data.tokenData
        const newSessionToken = createResult.data.token

        // 第二步：标记旧的 Session 已轮换（但不删除，保持旧 Session 仍然有效直到过期，以避免用户体验上的突变）
        const oldSessionCacheKey = SessionCacheKey.sessionToken(sessionToken)
        const updatedOldSessionData: SessionData = {
            ...sessionData,
            isRotate: true,
            rotatedAt: currentTimestamp()
        }
        const updateOldSessionResult = await cache.insertCache(oldSessionCacheKey, updatedOldSessionData, 10, false) // 旧 Session 保持 10 秒的过期时间，仅用于并发请求的平滑切换
        if (!updateOldSessionResult) return structuredReturn(false, 500, 'Failed to update old session during rotation')

        // 从用户映射中移除旧 token（新 token 已在 createSession 中自动加入映射）
        const sessionMappingCacheKey = SessionCacheKey.userSessionMapping(sessionData.userId)
        await cache.setRemove(sessionMappingCacheKey, sessionToken)

        return structuredReturn(true, 200, 'Session rotated successfully', {
            token: newSessionToken,
            tokenData: newSessionData,
            expiredAt: createResult.data.expiredAt
        })
    } catch (err) {
        return serviceErrorHandler(err, 'service/session', 'Error rotating session')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

type EditSessionPatch = Pick<SessionData, 'isPrimary' | 'currentProfile' | 'expiredAt'>
export const editSession = async (sessionToken: string, patch: Partial<EditSessionPatch>) => {
    logger.debug('service/session', 'Editing session', { sessionToken, patch })
    const lockKey = buildCacheKey('session.edit.lock', { token: sessionToken })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(lockKey, lockToken, 30, 'Session edit is already in progress. Please wait.')
    if (!lockResult.status) return lockResult

    try {
        const sessionData = await findSession(sessionToken)
        if (!sessionData.status || !sessionData.data)
            return structuredReturn(
                false,
                sessionData.code || 500,
                sessionData.message || 'Failed to find session for editing'
            )
        if (sessionData.data.expiredAt < currentTimestamp())
            return structuredReturn(false, 400, 'Session has expired and cannot be edited')

        const newExpire = patch.expiredAt
            ? patch.expiredAt - currentTimestamp()
            : sessionData.data.expiredAt - currentTimestamp()

        if (newExpire <= 10) return structuredReturn(false, 400, 'Invalid expiredAt value in patch')

        if (newExpire > SESSION_EXPIRE_SECONDS)
            return structuredReturn(false, 400, 'Expiration time exceeds maximum allowed')

        const updateKey = SessionCacheKey.sessionToken(sessionToken)

        const { needRotate: _needRotate, ...cleanSessionData } = sessionData.data
        const updatedSessionData = { ...cleanSessionData, ...patch }

        const updateResult = await cache.updateCache(updateKey, updatedSessionData, newExpire)

        if (!updateResult) return structuredReturn(false, 500, 'Failed to edit session')

        return structuredReturn(true, 200, 'Session edited successfully', updatedSessionData)
    } catch (err) {
        return serviceErrorHandler(err, 'service/session', 'Error editing session')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}
