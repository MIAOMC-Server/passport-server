import { AppStatus, Player, ProfileStatus, SubjectType, UserStatus } from '@generated/prisma/browser'
import { AppScope, RequiredIdentityDataShape } from '@passport-types/appScopes.type'
import { buildCacheKey } from '@passport-types/cache.type'
import { cache } from '@repo/cache.repo'
import { findApp } from '@service/app.service'
import { AuditService } from '@service/audit.service'
import { ensurePairwiseIdentifier } from '@service/pairwise.service'
import { findProfileWithPlayer } from '@service/profile.service'
import { findUser } from '@service/user.service'
import { currentTimestamp, generateHex, structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { appConfig } from '@util/getConfig.util'
import { lockOperation, unlockOperation } from '@util/lock.util'
import { logger } from '@util/logger.util'
import { randomUUID } from 'crypto'

const INTROSPECT_EXPIRE_SECONDS = (appConfig('INTROSPECT_EXPIRE_DAYS', 'number', 7) as number) * 24 * 3600
const INTROSPECT_ROTATE_SECONDS = (appConfig('INTROSPECT_ROTATE_DAYS', 'number', 3) as number) * 24 * 3600

const IntrospectCacheKey = {
    introspectToken: (token: string) => buildCacheKey('introspect.data', { token }),
    userIntrospectsMapping: (userId: string) => buildCacheKey('user.introspects', { userId })
}

export interface IntrospectTokenData {
    appId: string

    subjectType: SubjectType
    subjectId: string
    subjectName: string

    requiredData?: RequiredIdentityDataShape

    metaData: {
        pairwised: boolean
        isRotate: boolean
        rotatedAt: number | null
        createdAt: number
        expiredAt: number
    }

    internalData: {
        userId: string
        originalSubjectId: string
        firstPartyApp: boolean

        associatedPlayer?: Pick<Player, 'uuid' | 'playerName' | 'role'>
        requiredDataLastUpdatedAt?: number
    }
}

export const createIntrospect = async (appId: string, subjectType: SubjectType, subjectId: string) => {
    logger.debug('service/introspect', 'Creating introspect token', { appId, subjectId })

    // 操作上锁
    const lockKey = buildCacheKey('app.oauth.introspect.create.lock', { appId, subjectType, subjectId })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        90,
        'Too many introspect creation attempts, please try again later'
    )
    if (!lockResult.status) return lockResult

    const current = currentTimestamp()
    let structuredIntrospectData: IntrospectTokenData

    type PairwiseData = { enabled: true; identifier: string } | { enabled: false; identifier: null }
    type AppMetaData = { isInternal: boolean; appScope: AppScope[] }
    // 用户级别 Introspect 生成逻辑
    const constructUserIntrospect = async (pairwiseData: PairwiseData, appMetaData: AppMetaData) => {
        // 获取用户信息
        const findUserResult = await findUser('id', subjectId)
        if (!findUserResult.status || !findUserResult.data || findUserResult.code !== 200)
            return structuredReturn(
                false,
                findUserResult.code || 500,
                findUserResult.message || 'Error finding user for introspect creation'
            )

        if (findUserResult.data.status !== UserStatus.active) {
            return structuredReturn(false, 403, `Account is ${findUserResult.data.status}`)
        }

        let finalSubjectId: string = subjectId
        if (pairwiseData.enabled) {
            finalSubjectId = pairwiseData.identifier
        }

        // 开始构建 Introspect 数据
        structuredIntrospectData = {
            appId,
            subjectType,
            subjectId: finalSubjectId,
            subjectName: findUserResult.data.displayName || findUserResult.data.username,
            requiredData: null,
            metaData: {
                pairwised: pairwiseData.enabled,
                isRotate: false,
                rotatedAt: null,
                createdAt: current,
                expiredAt: current + INTROSPECT_EXPIRE_SECONDS
            },
            internalData: {
                userId: findUserResult.data.id,
                originalSubjectId: subjectId,
                firstPartyApp: appMetaData.isInternal,
                associatedPlayer: undefined
            }
        }

        return structuredReturn(true, 200, 'Introspect data constructed successfully', structuredIntrospectData)
    }

    const constructProfileIntrospect = async (pairwiseData: PairwiseData, appMetaData: AppMetaData) => {
        // 获取 Profile 相关信息
        const findProfileResult = await findProfileWithPlayer(subjectId)
        if (
            !findProfileResult.status ||
            !findProfileResult.data ||
            findProfileResult.code !== 200 ||
            // 没有 Player 直接抛错 审计在 函数内 已经完成
            !findProfileResult.data.player
        )
            return structuredReturn(
                false,
                findProfileResult.code || 500,
                findProfileResult.message || 'Error finding profile for introspect creation'
            )

        if (findProfileResult.data.status !== ProfileStatus.active) {
            return structuredReturn(false, 403, `Profile is ${findProfileResult.data.status}`)
        }

        const playerData = findProfileResult.data.player

        let finalSubjectId: string = subjectId
        if (pairwiseData.enabled) {
            finalSubjectId = pairwiseData.identifier
        }

        // 开始构建 Introspect 数据
        structuredIntrospectData = {
            appId,
            subjectType,
            subjectId: finalSubjectId,
            subjectName: findProfileResult.data.player?.playerName,
            requiredData: null,
            metaData: {
                pairwised: pairwiseData.enabled,
                isRotate: false,
                rotatedAt: null,
                createdAt: current,
                expiredAt: current + INTROSPECT_EXPIRE_SECONDS
            },
            internalData: {
                userId: findProfileResult.data.userId,
                originalSubjectId: subjectId,
                firstPartyApp: appMetaData.isInternal,
                associatedPlayer: {
                    playerName: playerData.playerName,
                    uuid: playerData.uuid,
                    role: playerData.role
                }
            }
        }

        return structuredReturn(true, 200, 'Introspect data constructed successfully', structuredIntrospectData)
    }

    try {
        // 先获取 App 信息
        const appMetaDataResult = await findApp(appId)
        if (!appMetaDataResult.status || !appMetaDataResult.data)
            return structuredReturn(false, appMetaDataResult.code || 400, appMetaDataResult.message || 'App not found')

        if (appMetaDataResult.data.status !== AppStatus.active) {
            return structuredReturn(false, 403, `App is ${appMetaDataResult.data.status}`)
        }

        const appMetaData = {
            isInternal: appMetaDataResult.data.isInternal,
            appScope: appMetaDataResult.data.scopes as AppScope[]
        } satisfies AppMetaData

        // 获取 Pairwise 信息
        const pairwiseResult = await ensurePairwiseIdentifier(appId, subjectType, subjectId)
        if (!pairwiseResult.status) return structuredReturn(false, pairwiseResult.code || 500, pairwiseResult.message)

        const isEnabled = pairwiseResult.data ? true : false
        let pairwiseData: PairwiseData = { enabled: false, identifier: null }

        if (isEnabled && pairwiseResult.data?.id) {
            pairwiseData = { enabled: true, identifier: pairwiseResult.data.id }
        }

        // 根据 subjectType 构建 Introspect 数据
        let constructedData: IntrospectTokenData
        switch (subjectType) {
            case 'user': {
                const constructionResult = await constructUserIntrospect(pairwiseData, appMetaData)
                if (!constructionResult.status || !constructionResult.data)
                    return structuredReturn(
                        false,
                        constructionResult.code || 500,
                        constructionResult.message || 'Internal Error'
                    )
                constructedData = constructionResult.data
                break
            }
            case 'profile': {
                const constructionResult = await constructProfileIntrospect(pairwiseData, appMetaData)
                if (!constructionResult.status || !constructionResult.data)
                    return structuredReturn(
                        false,
                        constructionResult.code || 500,
                        constructionResult.message || 'Internal Error'
                    )
                constructedData = constructionResult.data
                break
            }
            default:
                return structuredReturn(false, 400, 'Invalid subject type for introspect creation')
        }

        for (let attempt = 0; attempt < 32; attempt++) {
            const { status, data: token } = generateHex(128)
            if (!status || !token) return structuredReturn(false, 500, 'Error generating introspect token')

            const structuredKey = IntrospectCacheKey.introspectToken(token)

            const insertResult = await cache.insertCache(
                structuredKey,
                constructedData,
                constructedData.metaData.expiredAt - current,
                true
            )
            if (!insertResult) continue

            const userIntrospectsMappingKey = IntrospectCacheKey.userIntrospectsMapping(
                constructedData.internalData.userId
            )
            await cache.setAdd(userIntrospectsMappingKey, token)

            return structuredReturn(true, 200, 'Introspect token created successfully', {
                token,
                tokenData: constructedData
            })
        }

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

        const needRotate: boolean = findResult.metaData.expiredAt - current <= INTROSPECT_ROTATE_SECONDS
        if (findResult.metaData.expiredAt < current) return structuredReturn(false, 401, 'Introspect token has expired')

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

type EditIntrospectPatch = Pick<IntrospectTokenData, 'internalData' | 'metaData' | 'requiredData'>
export const editIntrospect = async (introspectToken: string, patch: Partial<EditIntrospectPatch>) => {
    logger.debug('service/introspect', 'Editing introspect token', { introspectToken, patch })

    const lockKey = buildCacheKey('introspect.update.lock', { token: introspectToken })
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

        if (findResult.metaData.expiredAt < currentTimestamp() - 30)
            return structuredReturn(false, 401, 'Introspect token has expired')

        const newExpire = patch.metaData?.expiredAt
            ? patch.metaData.expiredAt - currentTimestamp()
            : findResult.metaData.expiredAt - currentTimestamp()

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

/**
 * @todo 当前 Rotate 不检查用户是否已经撤销授权，到时候改 Introspect 接口的时候再改动
 */
export const rotateIntrospect = async (introspectToken: string) => {
    logger.debug('service/introspect', 'Rotating introspect token', { introspectToken })

    const lockKey = buildCacheKey('introspect.rotate.lock', { token: introspectToken })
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

        if (findResult.metaData.expiredAt < current) return structuredReturn(false, 401, 'Introspect token has expired')

        if (findResult.metaData.createdAt + INTROSPECT_ROTATE_SECONDS > current) {
            return structuredReturn(false, 400, 'Introspect token does not meet rotation requirements')
        }

        if (findResult.metaData.isRotate) {
            // 审计操作
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.app.rotateIntrospectRepeatedly',
                details: {
                    appId: findResult.appId
                }
            })

            return structuredReturn(
                false,
                400,
                'Introspect token has already been rotated once and cannot be rotated again'
            )
        }

        // 轮换逻辑开始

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
                    metaData: {
                        ...findResult.metaData,
                        createdAt: current,
                        expiredAt: current + INTROSPECT_EXPIRE_SECONDS,
                        isRotate: false,
                        rotatedAt: null
                    }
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
            metaData: {
                ...findResult.metaData,
                isRotate: true,
                rotatedAt: current,
                expiredAt: current + 10 // 旧 token 继续保持 10 秒的过期时间，给用户足够的时间完成新 token 的切换
            }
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
