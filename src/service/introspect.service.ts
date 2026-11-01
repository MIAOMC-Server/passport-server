import { Player } from '@generated/prisma/browser'
import { cache } from '@repo/cache.repo'
import { AuditService } from '@service/audit.service'
import { ensurePairwiseIdentifier } from '@service/pairwise.service'
import { findProfile, findProfileWithPlayer } from '@service/profile.service'
import { currentTimestamp, generateHex, structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { appConfig } from '@util/getConfig.util'
import { lockOperation, unlockOperation } from '@util/lock.util'
import { logger } from '@util/logger.util'
import { randomUUID } from 'crypto'

const INTROSPECT_EXPIRE_SECONDS = (appConfig('INTROSPECT_EXPIRE_DAYS', 'number', 7) as number) * 24 * 3600
const INTROSPECT_ROTATE_SECONDS = (appConfig('INTROSPECT_ROTATE_DAYS', 'number', 3) as number) * 24 * 3600

const IntrospectCacheKey = {
    introspectToken: (token: string) => `introspect:${token}`,
    userIntrospectsMapping: (userId: string) => `user:${userId}:introspects`
}

export interface IntrospectTokenData {
    appId: string

    profileId: string
    pairwised: boolean
    profileName: string
    profileRole: string

    createdAt: number
    expiredAt: number
    isRotate: boolean
    rotatedAt: number | null

    internalData: {
        userId: string
        originalProfileId: string
        profileAssociatedPlayer: Player
    }
}

export const createIntrospect = async (appId: string, profileId: string) => {
    logger.debug('service/introspect', 'Creating introspect token', { appId, profileId })

    // 操作上锁
    const lockKey = `app:${appId}:profile:${profileId}:introspect:lock:creating`
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        90,
        'Too many introspect creation attempts, please try again later'
    )
    if (!lockResult.status) return lockResult

    try {
        const current = currentTimestamp()
        const findProfileResult = await findProfileWithPlayer(profileId)
        if (!findProfileResult.status || !findProfileResult.data)
            return structuredReturn(false, findProfileResult.code, findProfileResult.message)

        // 检查 Profile 是否被禁用
        if (findProfileResult.data.status !== 'ACTIVE')
            return structuredReturn(
                false,
                403,
                'Profile is not active and cannot generate introspect token, please contact support, current status: ' +
                    findProfileResult.data.status
            )

        const profile = findProfileResult.data
        if (!profile.player) {
            // 理论上不应该出现 Profile 没有关联 Player 的情况，数据一致性检查已在 profile 侧统一处理，这里作为兜底保护
            AuditService.recordAudit({
                action: 'system.process.error',
                details: {
                    type: 'dataInconsistency',
                    scope: 'service/introspect.createIntrospect',
                    errorMessage: 'Profile is not associated with any player',
                    context: { appId, profileId }
                },
                profileId
            })
            return structuredReturn(false, 500, 'Profile is not associated with any player, please contact support')
        }
        const pairwiseResult = await ensurePairwiseIdentifier(profileId, appId)
        if (!pairwiseResult.status)
            return structuredReturn(false, pairwiseResult.code || 500, pairwiseResult.message || 'Pairwise error')
        const pairwisedId = pairwiseResult.data?.id

        const structuredData: IntrospectTokenData = {
            appId,

            profileId: pairwisedId ? pairwisedId : profile.id,
            pairwised: !!pairwisedId,
            profileName: profile.player.playerName,
            profileRole: profile.player.role,

            createdAt: current,
            expiredAt: current + INTROSPECT_EXPIRE_SECONDS,
            isRotate: false,
            rotatedAt: null,

            internalData: {
                userId: profile.userId,
                originalProfileId: profile.id,
                profileAssociatedPlayer: profile.player
            }
        }

        for (let attempt = 0; attempt < 32; attempt++) {
            const { status, data: token } = generateHex(128)
            if (!status || !token) return structuredReturn(false, 500, 'Error generating introspect token')

            const structuredKey = IntrospectCacheKey.introspectToken(token)

            const insertResult = await cache.insertCache(
                structuredKey,
                structuredData,
                structuredData.expiredAt - current,
                true
            )
            if (!insertResult) continue

            const userIntrospectsMappingKey = IntrospectCacheKey.userIntrospectsMapping(profile.userId)
            await cache.setAdd(userIntrospectsMappingKey, token)

            return structuredReturn(true, 200, 'Introspect token created successfully', {
                token,
                tokenData: structuredData
            })
        }

        AuditService.recordAudit({
            action: 'system.process.error',
            details: {
                type: 'dataInconsistency',
                scope: 'service/introspect.createIntrospect',
                errorMessage: 'Failed to create unique introspect token after multiple attempts',
                context: { appId, profileId }
            },
            profileId
        })

        return structuredReturn(false, 500, 'Failed to create unique introspect token, please try again')
    } catch (error) {
        return serviceErrorHandler(error, 'service/introspect', 'Error creating introspect token')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const findIntrospect = async (introspectToken: string) => {
    logger.debug('service/introspect', 'Finding introspect token', { introspectToken })

    try {
        const current = currentTimestamp()
        const introspectCacheKey = IntrospectCacheKey.introspectToken(introspectToken)
        const findResult = await cache.readCache<IntrospectTokenData>(introspectCacheKey)
        if (!findResult) return structuredReturn(false, 404, 'Introspect token not found')

        const needRotate: boolean = findResult.expiredAt - current <= INTROSPECT_ROTATE_SECONDS
        if (findResult.expiredAt < current) return structuredReturn(false, 401, 'Introspect token has expired')

        return structuredReturn(true, 200, 'Introspect token found successfully', { ...findResult, needRotate })
    } catch (error) {
        return serviceErrorHandler(error, 'service/introspect', 'Error finding introspect token')
    }
}

export const revokeIntrospect = async (introspectToken: string) => {
    logger.debug('service/introspect', 'Revoking introspect token', { introspectToken })

    try {
        const introspectCacheKey = IntrospectCacheKey.introspectToken(introspectToken)
        const findResult = await cache.readCache<IntrospectTokenData>(introspectCacheKey)
        if (!findResult) return structuredReturn(false, 404, 'Introspect token not found')

        const deleteResult = await cache.removeCache(introspectCacheKey)
        if (!deleteResult) return structuredReturn(false, 500, 'Failed to revoke introspect token')

        const userId = findResult.internalData?.userId
        if (userId) {
            const userIntrospectsMappingKey = IntrospectCacheKey.userIntrospectsMapping(userId)
            await cache.setRemove(userIntrospectsMappingKey, introspectToken)
        }

        return structuredReturn(true, 200, 'Introspect token revoked successfully')
    } catch (error) {
        return serviceErrorHandler(error, 'service/introspect', 'Error revoking introspect token')
    }
}

type EditIntrospectPatch = Pick<IntrospectTokenData, 'internalData' | 'expiredAt' | 'profileName' | 'profileRole'>
export const editIntrospect = async (introspectToken: string, patch: Partial<EditIntrospectPatch>) => {
    logger.debug('service/introspect', 'Editing introspect token', { introspectToken, patch })

    const lockKey = `introspect:${introspectToken}:lock:editing`
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        90,
        'Too many introspect edit attempts, please try again later'
    )
    if (!lockResult.status) return lockResult

    try {
        const introspectCacheKey = IntrospectCacheKey.introspectToken(introspectToken)
        const findResult = await cache.readCache<IntrospectTokenData>(introspectCacheKey)
        if (!findResult) return structuredReturn(false, 404, 'Introspect token not found')

        if (findResult.expiredAt < currentTimestamp() - 30)
            return structuredReturn(false, 401, 'Introspect token has expired')

        const newExpire = patch.expiredAt
            ? patch.expiredAt - currentTimestamp()
            : findResult.expiredAt - currentTimestamp()

        if (newExpire <= 10) return structuredReturn(false, 400, 'Invalid expiration time')

        if (newExpire > INTROSPECT_EXPIRE_SECONDS)
            return structuredReturn(false, 400, 'Expiration time exceeds maximum allowed')

        const updatedData = { ...findResult, ...patch }
        const updateResult = await cache.updateCache(introspectCacheKey, updatedData, newExpire)

        if (!updateResult) return structuredReturn(false, 500, 'Failed to edit introspect token')

        return structuredReturn(true, 200, 'Introspect token edited successfully', updatedData)
    } catch (error) {
        return serviceErrorHandler(error, 'service/introspect', 'Error editing introspect token')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const revokeAllIntrospectsForUser = async (userId: string) => {
    logger.debug('service/introspect', 'Revoking all introspect tokens for user', { userId })

    try {
        const userIntrospectsMappingKey = IntrospectCacheKey.userIntrospectsMapping(userId)
        const introspectTokens = await cache.setMembers(userIntrospectsMappingKey)
        if (!introspectTokens || introspectTokens.length === 0)
            return structuredReturn(true, 200, 'No introspect tokens to revoke for user')

        const revokePromises = introspectTokens.map((token) =>
            cache.removeCache(IntrospectCacheKey.introspectToken(token))
        )

        const revokeResults = await Promise.all(revokePromises)
        const revokedCount = revokeResults.filter(Boolean).length

        await cache.removeCache(userIntrospectsMappingKey)

        // 审计操作 user.oauth.app.revokeAllIntrospects
        AuditService.recordAudit({
            action: 'user.oauth.app.revokeAllIntrospects',
            details: {
                userId,
                revoked: { success: revokedCount, failed: introspectTokens.length - revokedCount }
            },
            userId
        })

        return structuredReturn(true, 200, 'All introspect tokens revoked for user', {
            revoked: revokedCount,
            failed: introspectTokens.length - revokedCount
        })
    } catch (error) {
        return serviceErrorHandler(error, 'service/introspect', 'Error revoking all introspect tokens for user')
    }
}

export const rotateIntrospect = async (introspectToken: string) => {
    logger.debug('service/introspect', 'Rotating introspect token', { introspectToken })

    const lockKey = `introspect:${introspectToken}:lock:rotating`
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        90,
        'Too many introspect rotation attempts, please try again later'
    )
    if (!lockResult.status) return lockResult
    try {
        const current = currentTimestamp()
        const oldCacheKey = IntrospectCacheKey.introspectToken(introspectToken)
        const findResult = await cache.readCache<IntrospectTokenData>(oldCacheKey)
        if (!findResult) return structuredReturn(false, 404, 'Introspect token not found')

        if (findResult.expiredAt < current) return structuredReturn(false, 401, 'Introspect token has expired')

        if (findResult.createdAt + INTROSPECT_ROTATE_SECONDS > current) {
            return structuredReturn(false, 400, 'Introspect token does not meet rotation requirements')
        }

        if (findResult.isRotate) {
            // 审计操作
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.rotateIntrospectRepeatedly',
                details: {
                    userId: findResult.internalData?.userId || findResult.profileId,
                    appId: findResult.appId,
                    profileId: findResult.profileId
                }
            })

            return structuredReturn(
                false,
                400,
                'Introspect token has already been rotated once and cannot be rotated again'
            )
        }

        // 轮换逻辑开始
        // 检查 Profile 是否被禁用
        const currentProfileStatus = await findProfile(findResult.internalData.originalProfileId)
        if (!currentProfileStatus.status || !currentProfileStatus.data)
            return structuredReturn(
                false,
                currentProfileStatus.code || 404,
                currentProfileStatus.message || 'Profile not found'
            )
        if (currentProfileStatus.data.status !== 'ACTIVE')
            return structuredReturn(
                false,
                403,
                'Profile is not active and cannot rotate introspect token, please contact support, current status: ' +
                    currentProfileStatus.data.status
            )

        // 第一步：生成一个新 token
        let newToken: string | undefined
        for (let attempt = 0; attempt < 32; attempt++) {
            const { status, data: token } = generateHex(128)
            if (!status || !token) return structuredReturn(false, 500, 'Error generating new introspect token')

            const newCacheKey = IntrospectCacheKey.introspectToken(token)
            const insertResult = await cache.insertCache(
                newCacheKey,
                {
                    ...findResult,
                    createdAt: current,
                    expiredAt: current + INTROSPECT_EXPIRE_SECONDS,
                    isRotate: false,
                    rotatedAt: null
                } satisfies IntrospectTokenData,
                INTROSPECT_EXPIRE_SECONDS,
                true
            )
            if (insertResult) {
                newToken = token
                break
            }
        }

        if (!newToken) return structuredReturn(false, 500, 'Failed to generate unique new introspect token')

        // 第二步：标记旧的 Introspect 已轮换（但不删除，保持旧 token 仍然有效直到过期，以避免用户体验上的突变）
        const updatedOldData: IntrospectTokenData = {
            ...findResult,
            isRotate: true,
            rotatedAt: current,
            expiredAt: current + 10 // 旧 token 继续保持 10 秒的过期时间，给用户足够的时间完成新 token 的切换
        }

        await cache.updateCache(oldCacheKey, updatedOldData, 10)

        // 从用户映射中移除旧 token（新 token 已在上面自动加入映射）
        const userId = findResult.internalData?.userId
        if (userId) {
            const userIntrospectsMappingKey = IntrospectCacheKey.userIntrospectsMapping(userId)
            await cache.setRemove(userIntrospectsMappingKey, introspectToken)
            await cache.setAdd(userIntrospectsMappingKey, newToken)
        }

        return structuredReturn(true, 200, 'Introspect token rotated successfully', { introspectToken: newToken })
    } catch (error) {
        return serviceErrorHandler(error, 'service/introspect', 'Error rotating introspect token')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}
