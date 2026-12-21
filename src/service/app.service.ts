import { App, AppStatus, SubjectType } from '@generated/prisma/browser'
import { AppScope } from '@passport-types/appScopes.type'
import { RecordChange } from '@passport-types/audit.type'
import { buildCacheKey } from '@passport-types/cache.type'
import {
    areProfilesAuthorized,
    batchDeleteConsentsByApp,
    batchReadProfileAuthorizedAppsList,
    deleteApp,
    deleteProfileAuthorizations,
    deleteUserAuthorizations,
    insertApp,
    InsertAppParams,
    insertProfileAuthorization,
    insertUserAuthorization,
    isProfileAuthorized,
    isUserAuthorized,
    readApp,
    readAppList,
    readAppListByUser,
    ReadAppListFilters,
    readProfileAuthorizedAppsList,
    readUserAuthorizedApps,
    updateApp,
    UpdateAppParams
} from '@repo/app.repo'
import { cache } from '@repo/cache.repo'
import { batchDeletePairwiseByApp } from '@repo/pairwise.repo'
import { AuditService } from '@service/audit.service'
import { AppIdentityScopeHelper } from '@util/appScopeHelper.util'
import { currentTimestamp, generateHex, normalizeCallbackUrls, structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { lockOperation, unlockOperation } from '@util/lock.util'
import { logger } from '@util/logger.util'
import { createHmac, randomUUID, timingSafeEqual } from 'crypto'

export const findAppSecret = async (appId: string) => {
    logger.debug('service/apps', 'getting app secret', { appId })
    try {
        const cached = await cache.readCache<string>(buildCacheKey('app.secret', { appId }))
        if (cached) return structuredReturn(true, 200, 'App secret retrieved successfully', cached)

        const dbResult = await readApp(appId)
        if (!dbResult.status || !dbResult.data) return structuredReturn(false, dbResult.code, dbResult.message)

        if (dbResult.data.status !== AppStatus.active) {
            return structuredReturn(false, 403, `App is ${dbResult.data.status}`)
        }

        const cacheResult = await cache.insertCache(
            buildCacheKey('app.secret', { appId }),
            dbResult.data.secret,
            30 * 60
        )
        if (!cacheResult) logger.error('service/apps', 'failed to cache app secret', { appId })

        return structuredReturn(true, 200, 'App secret retrieved successfully', dbResult.data.secret)
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error retrieving app secret')
    }
}

interface AppSignatureData {
    appId: string
    appNonce: string
    expiredAt: number
    body: string
}

export const verifyAppSignature = async (data: AppSignatureData, signature: string) => {
    logger.debug('service/apps', 'verifying app signature', { appId: data.appId })

    const current = currentTimestamp()
    if (data.expiredAt < current) return structuredReturn(false, 400, 'Signature expired')
    if (data.expiredAt - current > 60 * 60)
        return structuredReturn(false, 400, 'ExpiredAt value is too far in the future')

    const nonceKey = buildCacheKey('app.signatureNonce.lock', {
        appId: data.appId,
        appNonce: data.appNonce,
        signature
    })
    try {
        const appSecretResult = await findAppSecret(data.appId)
        if (!appSecretResult.status || !appSecretResult.data)
            return structuredReturn(false, appSecretResult.code, appSecretResult.message)
        const appSecret = appSecretResult.data

        const stringPendingSignature = `${data.appId}:${data.appNonce}:${data.expiredAt}:${data.body}`
        const calcSignature = createHmac('sha256', appSecret).update(stringPendingSignature).digest('hex')

        // 使用 timingSafeEqual 进行安全比较，防止时序攻击
        const calcBuf = Buffer.from(calcSignature, 'hex')
        const recvBuf = Buffer.from(signature, 'hex')
        if (calcBuf.length !== recvBuf.length) return structuredReturn(false, 401, 'Invalid signature')
        const safetyCheck = timingSafeEqual(calcBuf, recvBuf)
        if (!safetyCheck) return structuredReturn(false, 401, 'Invalid signature')

        const nonceResult = await cache.lockNonce(nonceKey, data.expiredAt - current + 15)
        if (!nonceResult) return structuredReturn(false, 400, 'Signature nonce has already been used')

        return structuredReturn(true, 200, 'Signature verified successfully')
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error verifying app signature')
    }
}

export interface CreateAppParams {
    name: string
    description: string
    url: string
    iconURL?: string

    scopes?: AppScope[]
    pairwise?: boolean
    callbackUrls?: string[]
    subjectType: SubjectType
}

export const createApp = async (Params: CreateAppParams, createdByUserId?: string) => {
    logger.debug('service/apps', 'creating app', { appName: Params.name, createdByUserId })

    const lockKey = buildCacheKey('app.create.lock', { name: Params.name })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        30,
        'Another app with the same name is being created. Please try again later.'
    )
    if (!lockResult.status) {
        AuditService.recordAudit({
            action: 'user.app.create.failed',
            details: {
                userId: createdByUserId ?? 'unknown',
                errorReason: lockResult.message || 'Another app with the same name is being created'
            },
            userId: createdByUserId
        })
        return lockResult
    }

    try {
        if (Params.scopes && Params.scopes.length > 0) {
            const validScopesResult = AppIdentityScopeHelper.verify(Params.scopes)
            if (!validScopesResult) {
                AuditService.recordAudit({
                    action: 'user.app.create.failed',
                    details: {
                        userId: createdByUserId ?? 'unknown',
                        errorReason: 'Invalid app scopes provided'
                    },
                    userId: createdByUserId
                })
                return structuredReturn(false, 400, 'Invalid app scopes provided')
            }
        }

        const normalizedScopes = AppIdentityScopeHelper.normalize(Params.scopes ?? ['passport:identity:none'])

        const secretKeyResult = generateHex(64)
        if (!secretKeyResult.status || !secretKeyResult.data) {
            logger.error('repo/apps', 'Error generating secret key', { error: secretKeyResult })
            AuditService.recordAudit({
                action: 'user.app.create.failed',
                details: {
                    userId: createdByUserId ?? 'unknown',
                    errorReason: 'Error generating secret key'
                },
                userId: createdByUserId
            })
            return structuredReturn(false, 500, 'Error generating secret key')
        }

        // 入库前 normalize callbackUrls，确保数据库中只存预处理后的 URL
        let normalizedCallbackUrls: string[] = []
        if (Params.callbackUrls && Params.callbackUrls.length > 0) {
            const normalizeResult = normalizeCallbackUrls(Params.callbackUrls)
            if (!normalizeResult.status) {
                AuditService.recordAudit({
                    action: 'user.app.create.failed',
                    details: {
                        userId: createdByUserId ?? 'unknown',
                        errorReason: 'Invalid callback URL provided'
                    },
                    userId: createdByUserId
                })
                return structuredReturn(false, 400, 'Invalid callback URL provided')
            }
            normalizedCallbackUrls = normalizeResult.data
        }

        const dataToInsert = {
            info: {
                name: Params.name,
                description: Params.description,
                appURL: Params.url,
                iconURL: Params.iconURL
            },
            subjectType: Params.subjectType,
            secret: secretKeyResult.data,
            pairwise: Params.pairwise ?? true,
            scopes: normalizedScopes,
            createdByUserId: createdByUserId,
            callbackUrls: normalizedCallbackUrls
        } satisfies InsertAppParams

        const insertResult = await insertApp(dataToInsert)
        if (!insertResult.status || !insertResult.data) {
            AuditService.recordAudit({
                action: 'user.app.create.failed',
                details: {
                    userId: createdByUserId ?? 'unknown',
                    errorReason: insertResult.message || 'Failed to create app'
                },
                userId: createdByUserId
            })
            return structuredReturn(false, insertResult.code, insertResult.message)
        }

        AuditService.recordAudit({
            action: 'user.app.create.success',
            details: {
                appId: insertResult.data.id,
                userId: createdByUserId ?? 'unknown'
            },
            userId: createdByUserId
        })

        return structuredReturn(true, 200, 'App created successfully', {
            appId: insertResult.data.id,
            secret: secretKeyResult.data
        })
    } catch (error) {
        AuditService.recordAudit({
            action: 'user.app.create.failed',
            details: {
                userId: createdByUserId ?? 'unknown',
                errorReason: error instanceof Error ? error.message : 'Unknown error'
            },
            userId: createdByUserId
        })
        return serviceErrorHandler(error, 'service/apps', 'Error creating app')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

type FindAppResult = Omit<App, 'secret'>
export const findApp = async (appId: string) => {
    logger.debug('service/apps', 'reading app', { appId })
    const cacheKey = buildCacheKey('app.info', { appId })
    try {
        const cachedResult = await cache.readCache<FindAppResult>(cacheKey)
        if (cachedResult) return structuredReturn(true, 200, 'App retrieved successfully', cachedResult)

        const result = await readApp(appId)
        if (!result.status) return structuredReturn(false, result.code, result.message)

        const { secret: _secret, ...appData } = result.data as App
        const safeAppData = appData as FindAppResult

        // 缓存结果
        void cache.insertCache(cacheKey, safeAppData, 30 * 60)

        return structuredReturn(true, 200, 'App retrieved successfully', safeAppData)
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error reading app')
    }
}

export const findAppList = async (offset: number = 0, limit: number = 20, filters?: ReadAppListFilters) => {
    logger.debug('service/apps', 'reading app list', { offset, limit, filters })
    try {
        if (limit > 100) return structuredReturn(false, 400, 'Limit cannot exceed 100')

        const result = await readAppList(offset, limit, filters)
        if (!result.status) return structuredReturn(false, result.code, result.message)

        return structuredReturn(true, 200, 'App list retrieved successfully', result.data)
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error reading app list')
    }
}

export const editApp = async (appId: string, updateData: UpdateAppParams, revokeAllConsent: boolean = true) => {
    logger.debug('service/apps', 'updating app info', { appId })

    const appCacheKey = buildCacheKey('app.info', { appId })
    const lockKey = buildCacheKey('app.update.lock', { appId })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        90,
        'This app is being updated by another process. Please try again later.'
    )

    if (!lockResult.status) {
        AuditService.recordAudit({
            action: 'user.app.update.failed',
            details: { appId, errorReason: lockResult.message || 'This app is being updated by another process' }
        })
        return lockResult
    }

    let existingOwnerId: string | undefined

    try {
        const appResult = await readApp(appId)
        if (!appResult.status || !appResult.data) {
            AuditService.recordAudit({
                action: 'user.app.update.failed',
                details: { appId, errorReason: appResult.message || 'App not found' }
            })
            return structuredReturn(false, appResult.code, appResult.message)
        }

        const existingApp = appResult.data
        existingOwnerId = existingApp.createdByUserId ?? undefined

        const changes: RecordChange = {}
        if (updateData.status !== undefined) {
            changes.status = { former: existingApp.status, current: updateData.status }
        }
        if (updateData.isInternal !== undefined) {
            changes.isInternal = { former: existingApp.isInternal, current: updateData.isInternal }
        }
        if (updateData.info?.name !== undefined) {
            changes.name = { former: existingApp.name, current: updateData.info.name }
        }
        if (updateData.info?.description !== undefined) {
            changes.description = { former: existingApp.description ?? null, current: updateData.info.description }
        }
        if (updateData.info?.iconURL !== undefined) {
            changes.appIcon = { former: existingApp.appIcon ?? null, current: updateData.info.iconURL ?? null }
        }
        if (updateData.info?.appURL !== undefined) {
            changes.appUrl = { former: existingApp.appUrl ?? null, current: updateData.info.appURL }
        }
        if (updateData.callbackUrls !== undefined) {
            changes.callbackUrls = {
                former: (existingApp.callbackUrls ?? []).join(','),
                current: updateData.callbackUrls.join(',')
            }
        }
        if (updateData.scopes !== undefined) {
            changes.scopes = {
                former: (existingApp.scopes ?? []).join(','),
                current: updateData.scopes.join(',')
            }
        }
        if (updateData.createdByUserId !== undefined) {
            changes.createdByUserId = {
                former: existingApp.createdByUserId ?? null,
                current: updateData.createdByUserId ?? null
            }
        }

        const updateResult = await updateApp(appId, updateData)

        if (!updateResult.status) {
            logger.error('service/apps', 'failed to update app basic info', { appId })
            AuditService.recordAudit({
                action: 'user.app.update.failed',
                details: { appId, errorReason: 'Failed to update app basic info' },
                userId: existingOwnerId
            })
            return structuredReturn(false, 500, 'Failed to update app basic info')
        }

        // 先改再撤销
        const isScopeUpdated = !AppIdentityScopeHelper.isEqual(
            existingApp.scopes,
            updateData.scopes ?? existingApp.scopes
        )

        if (updateData.scopes && revokeAllConsent && isScopeUpdated) {
            // 先撤销数据库中所有关于该 App 的授权，再写入全局撤销时间戳，避免并发读库写回过期的已授权缓存
            const batchRevokeConsentsResult = await batchDeleteConsentsByApp(existingApp.subjectType, appId)
            if (!batchRevokeConsentsResult.status) {
                AuditService.recordAudit({
                    action: 'user.app.update.failed',
                    details: { appId, errorReason: 'Failed to revoke user consents' },
                    userId: existingOwnerId
                })
                return structuredReturn(false, 500, 'Failed to revoke user consents')
            }

            const cacheKey = buildCacheKey('app.oauth.revokedAllAt', { appId })
            const cacheInsertResult = await cache.insertCache(cacheKey, currentTimestamp('milliseconds'), 60 * 60)
            if (!cacheInsertResult) {
                AuditService.recordAudit({
                    action: 'user.app.update.failed',
                    details: { appId, errorReason: 'Failed to revoke user consents' },
                    userId: existingOwnerId
                })
                return structuredReturn(false, 500, 'Failed to revoke user consents')
            }
        }

        // 删除 App 缓存（若状态发生变更，同步清除 app.secret 缓存，确保停用/封禁在下次验签时立刻生效）
        const cacheDeleteResult = await cache.removeCache(appCacheKey)
        if (!cacheDeleteResult)
            logger.error('service/apps', 'failed to delete app info cache after app update', { appId })

        if (updateData.status !== undefined && updateData.status !== existingApp.status) {
            const secretCacheDeleteResult = await cache.removeCache(buildCacheKey('app.secret', { appId }))
            if (!secretCacheDeleteResult)
                logger.error('service/apps', 'failed to delete app secret cache after app status update', { appId })
        }

        AuditService.recordAudit({
            action: 'user.app.update.success',
            details: { appId, changes },
            userId: existingOwnerId
        })

        return structuredReturn(true, 200, 'App basic info updated successfully')
    } catch (error) {
        AuditService.recordAudit({
            action: 'user.app.update.failed',
            details: { appId, errorReason: error instanceof Error ? error.message : 'Unknown error' },
            userId: existingOwnerId
        })
        return serviceErrorHandler(error, 'service/apps', 'Error updating app basic info')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const transferAppOwnership = async (appId: string, newOwnerUserId: string) => {
    logger.debug('service/apps', 'transferring app ownership', { appId, newOwnerUserId })
    try {
        const appResult = await readApp(appId)
        if (!appResult.status || !appResult.data) return structuredReturn(false, appResult.code, appResult.message)

        const updateResult = await updateApp(appId, { createdByUserId: newOwnerUserId })
        if (!updateResult.status) {
            logger.error('service/apps', 'failed to transfer app ownership', { appId, newOwnerUserId })
            return structuredReturn(false, 500, 'Failed to transfer app ownership')
        }

        AuditService.recordAudit({
            action: 'user.app.transferOwnership',
            details: {
                appId,
                fromUserId: appResult.data.createdByUserId || 'unknown',
                toUserId: newOwnerUserId
            },
            userId: appResult.data.createdByUserId || undefined
        })

        const cacheDeleteResult = await cache.removeCache(buildCacheKey('app.info', { appId }))
        if (!cacheDeleteResult)
            logger.error('service/apps', 'failed to delete app info cache after ownership transfer', { appId })

        return structuredReturn(true, 200, 'App ownership transferred successfully')
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error transferring app ownership')
    }
}

// TODO：实现 ROTATE 函数，允许重置 SECRET、 实现 App Scope 功能，可以设置一些 Set 去预定义某些能力，例如 profile:read、audit:read 等等。

export const rotateAppSecret = async (appId: string) => {
    logger.debug('service/apps', 'rotating app secret', { appId })
    let existingOwnerId: string | undefined
    try {
        const appResult = await readApp(appId)
        if (!appResult.status || !appResult.data) {
            AuditService.recordAudit({
                action: 'user.app.rotateSecret.failed',
                details: { appId, errorReason: appResult.message || 'App not found' }
            })
            return structuredReturn(false, appResult.code, appResult.message)
        }

        existingOwnerId = appResult.data.createdByUserId ?? undefined

        const secretKeyResult = generateHex(64)
        if (!secretKeyResult.status || !secretKeyResult.data) {
            logger.error('repo/apps', 'Error generating new secret key', { error: secretKeyResult })
            AuditService.recordAudit({
                action: 'user.app.rotateSecret.failed',
                details: { appId, errorReason: 'Error generating new secret key' },
                userId: existingOwnerId
            })
            return structuredReturn(false, 500, 'Error generating new secret key')
        }

        const updateResult = await updateApp(appId, { secret: secretKeyResult.data })
        if (!updateResult.status) {
            logger.error('service/apps', 'failed to rotate app secret', { appId })
            AuditService.recordAudit({
                action: 'user.app.rotateSecret.failed',
                details: { appId, errorReason: 'Failed to rotate app secret' },
                userId: existingOwnerId
            })
            return structuredReturn(false, 500, 'Failed to rotate app secret')
        }

        AuditService.recordAudit({
            action: 'user.app.rotateSecret.success',
            details: { appId },
            userId: existingOwnerId
        })

        const cacheDeleteResult = await cache.removeCache(buildCacheKey('app.secret', { appId }))
        if (!cacheDeleteResult)
            logger.error('service/apps', 'failed to delete app secret cache after rotation', { appId })

        return structuredReturn(true, 200, 'App secret rotated successfully', {
            appId,
            newSecret: secretKeyResult.data
        })
    } catch (error) {
        AuditService.recordAudit({
            action: 'user.app.rotateSecret.failed',
            details: { appId, errorReason: error instanceof Error ? error.message : 'Unknown error' },
            userId: existingOwnerId
        })
        return serviceErrorHandler(error, 'service/apps', 'Error rotating app secret')
    }
}

export const isProfileAuthorizedThisApp = async (profileId: string, appId: string) => {
    logger.debug('service/apps', 'checking if profile is authorized for app', { profileId, appId })

    try {
        const profileAuthorizedResult = await isProfileAuthorized(profileId, appId)
        return profileAuthorizedResult
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error checking profile authorization for app')
    }
}

export const areProfilesAuthorizedThisApp = async (profileId: string[], appId: string) => {
    logger.debug('service/apps', 'checking if profile is authorized for app', { profileId, appId })

    try {
        const profileAuthorizedResult = await areProfilesAuthorized(profileId, appId)
        return profileAuthorizedResult
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error checking profile authorization for app')
    }
}

export const isSubjectAuthorizedThisApp = async (appId: string, subjectType: SubjectType, subjectId: string) => {
    logger.debug('service/apps', 'checking if subject is authorized for app', { subjectType, subjectId, appId })

    const cacheKey = buildCacheKey('app.subjectAuthorized', { appId, subjectType, subjectId })

    try {
        // 先检查缓存
        const cached = await cache.readCache<{ authorized: boolean; consentAt: number }>(cacheKey)
        if (cached && cached.authorized === true) {
            // 检查 App 是否在缓存写入后被批量撤销过授权
            const revokedAtCacheKey = buildCacheKey('app.oauth.revokedAllAt', { appId })
            const revokedAtCached = await cache.readCache<number>(revokedAtCacheKey)

            if (revokedAtCached && revokedAtCached >= cached.consentAt) {
                // 缓存已失效（可能已被撤销，也可能已被用户重新授权），移除旧缓存并回退到数据库校验最新状态
                await cache.removeCache(cacheKey)
            } else {
                return structuredReturn(true, 200, 'Subject authorization check completed', { authorized: true })
            }
        }

        // 在查询数据库前记录检查时间，避免查询期间发生批量撤销导致旧结果被缓存为更新的时间戳
        const checkedAt = currentTimestamp('milliseconds')

        let authorizedResult
        switch (subjectType) {
            case 'profile':
                authorizedResult = await isProfileAuthorized(subjectId, appId)
                break
            case 'user':
                authorizedResult = await isUserAuthorized(subjectId, appId)
                break
            default:
                return structuredReturn(false, 400, 'Invalid subject type')
        }

        if (!authorizedResult.status) return structuredReturn(false, authorizedResult.code, authorizedResult.message)

        // 如果授权，缓存结果
        if (authorizedResult.data?.authorized) {
            const cacheInsertResult = await cache.insertCache(
                cacheKey,
                { authorized: true, consentAt: checkedAt },
                30 * 60
            ) // 缓存30分钟
            // 缓存失败不影响结果返回，但记录日志
            if (!cacheInsertResult)
                logger.error('service/apps', 'failed to cache subject authorization result', {
                    subjectType,
                    subjectId,
                    appId
                })
        }

        return structuredReturn(true, 200, 'Subject authorization check completed', {
            authorized: authorizedResult.data?.authorized ?? false
        })
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error checking subject authorization for app')
    }
}

export const isUserAuthorizedThisApp = async (userId: string, appId: string) => {
    logger.debug('service/apps', 'checking if profile is authorized for app', { userId, appId })

    try {
        const profileAuthorizedResult = await isUserAuthorized(userId, appId)
        return profileAuthorizedResult
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error checking profile authorization for app')
    }
}

export const removeApp = async (appId: string, reason: string = 'User requested app deletion') => {
    logger.debug('service/apps', 'deleting app', { appId, reason })

    const lockKey = buildCacheKey('app.delete.lock', { appId })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        90,
        'This app is being deleted by another process. Please try again later.'
    )
    if (!lockResult.status) {
        AuditService.recordAudit({
            action: 'user.app.delete.failed',
            details: { appId, errorReason: lockResult.message || 'This app is being deleted by another process' }
        })
        return lockResult
    }

    let existingOwnerId: string | undefined

    try {
        const isAppExistResult = await readApp(appId)
        if (!isAppExistResult.status || !isAppExistResult.data) {
            AuditService.recordAudit({
                action: 'user.app.delete.failed',
                details: { appId, errorReason: isAppExistResult.message || 'App not found' }
            })
            return structuredReturn(false, isAppExistResult.code, isAppExistResult.message)
        }

        existingOwnerId = isAppExistResult.data.createdByUserId ?? undefined

        const appDeleteResult = await deleteApp('id', appId)
        if (!appDeleteResult.status) {
            logger.error('service/apps', 'failed to delete app', { appId })
            AuditService.recordAudit({
                action: 'user.app.delete.failed',
                details: { appId, errorReason: 'Failed to delete app' },
                userId: existingOwnerId
            })
            return structuredReturn(false, 500, 'Failed to delete app')
        }

        const userConsentDeleteResult = await batchDeleteConsentsByApp(isAppExistResult.data.subjectType, appId)
        if (!userConsentDeleteResult.status)
            logger.error('service/apps', 'failed to delete user consents for app', { appId })

        const pairwiseDeleteResult = await batchDeletePairwiseByApp(appId)
        if (!pairwiseDeleteResult.status)
            logger.error('service/apps', 'failed to delete pairwise records for app', { appId })

        AuditService.recordAudit({
            action: 'user.app.delete.success',
            details: { appId, reason },
            userId: existingOwnerId
        })

        const cachedSecretDeleteResult = await cache.removeCache(buildCacheKey('app.secret', { appId }))
        if (!cachedSecretDeleteResult)
            logger.error('service/apps', 'failed to delete app secret cache after app deletion', { appId })

        const appInfoCacheDeleteResult = await cache.removeCache(buildCacheKey('app.info', { appId }))
        if (!appInfoCacheDeleteResult)
            logger.error('service/apps', 'failed to delete app info cache after app deletion', { appId })

        return structuredReturn(true, 200, 'App deleted successfully')
    } catch (error) {
        AuditService.recordAudit({
            action: 'user.app.delete.failed',
            details: { appId, errorReason: error instanceof Error ? error.message : 'Unknown error' },
            userId: existingOwnerId
        })
        return serviceErrorHandler(error, 'service/apps', 'Error deleting app')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const findAppListByUser = async (userId: string, offset: number = 0, limit: number = 10) => {
    logger.debug('service/apps', 'listing apps created by user', { userId, offset, limit })

    // 正常只允许创建5个应用，所以默认20条已经足够了，暂时不提供分页参数
    if (limit > 100) return structuredReturn(false, 400, 'Limit cannot exceed 100')

    try {
        const result = await readAppListByUser(userId, offset, limit)
        if (!result.status) return structuredReturn(false, result.code, result.message)

        return structuredReturn(true, 200, 'App list retrieved successfully', result.data)
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error listing apps by user ID')
    }
}

export const authorizeApp = async (type: 'user' | 'profile', identifier: string, appId: string) => {
    logger.debug('service/apps', 'authorizing app', { type, identifier, appId })
    try {
        const appResult = await readApp(appId)
        if (!appResult.status || !appResult.data) return structuredReturn(false, appResult.code, appResult.message)

        let authResult
        if (type === 'user') {
            const userAuthorizedResult = await isUserAuthorized(identifier, appId)
            if (!userAuthorizedResult.status || userAuthorizedResult.data?.authorized === undefined)
                return structuredReturn(false, userAuthorizedResult.code, userAuthorizedResult.message)

            if (userAuthorizedResult.data.authorized)
                return structuredReturn(true, 200, 'User is already authorized for this app')

            authResult = await insertUserAuthorization(identifier, appId)
        } else {
            const profileAuthorizedResult = await isProfileAuthorized(identifier, appId)
            if (!profileAuthorizedResult.status || profileAuthorizedResult.data?.authorized === undefined)
                return structuredReturn(false, profileAuthorizedResult.code, profileAuthorizedResult.message)

            if (profileAuthorizedResult.data.authorized)
                return structuredReturn(true, 200, 'Profile is already authorized for this app')
            authResult = await insertProfileAuthorization(identifier, appId)
        }

        if (!authResult.status) return structuredReturn(false, authResult.code, authResult.message)

        const authCacheKey = buildCacheKey('app.subjectAuthorized', { appId, subjectType: type, subjectId: identifier })
        const cacheDeleteResult = await cache.removeCache(authCacheKey)
        if (!cacheDeleteResult)
            logger.error('service/apps', 'failed to delete subject authorization cache after authorizing app', {
                type,
                identifier,
                appId
            })

        return structuredReturn(true, 200, 'App authorized successfully')
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error authorizing app')
    }
}

export const isAppBelongToUser = async (appId: string, userId: string) => {
    logger.debug('service/apps', 'checking if app belongs to user', { appId, userId })
    try {
        const findResult = await readApp(appId)
        if (!findResult.status || !findResult.data) return structuredReturn(false, findResult.code, findResult.message)

        const appData = findResult.data
        const isOwner = appData.createdByUserId === userId

        return structuredReturn(
            isOwner,
            isOwner ? 200 : 403,
            isOwner ? 'App belongs to user' : 'App does not belong to user',
            {
                isBelongToUser: isOwner
            }
        )
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error checking app ownership')
    }
}

type FindProfileAuthorizedListInput<IsBatch extends boolean> = IsBatch extends true ? string[] : string
export const findProfileAuthorizedList = async <IsBatch extends boolean>(
    isBatch: IsBatch,
    profileId: FindProfileAuthorizedListInput<IsBatch>
) => {
    logger.debug('service/apps', 'Finding authorized apps for profile', { profileId })
    try {
        let result

        if (isBatch) {
            result = await batchReadProfileAuthorizedAppsList(profileId as string[])
        } else {
            result = await readProfileAuthorizedAppsList(profileId as string)
        }

        if (!result.status || result.data === undefined) return structuredReturn(false, result.code, result.message)

        return structuredReturn(true, 200, 'Profile authorized apps retrieved successfully', result.data)
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error finding profile authorized apps')
    }
}

export const findUserAuthorizedList = async (userId: string) => {
    logger.debug('service/apps', 'Finding authorized apps for user', { userId })

    try {
        const result = await readUserAuthorizedApps(userId)

        if (!result.status || result.data === undefined) return structuredReturn(false, result.code, result.message)

        return structuredReturn(true, 200, 'User authorized apps retrieved successfully', result.data)
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error finding user authorized apps')
    }
}

export const revokeAppAuthorization = async (subjectType: SubjectType, subjectId: string, appId: string) => {
    logger.debug('service/apps', 'Revoking profile authorization for app', {
        payload: `${subjectType}${subjectId}`,
        appId
    })

    const cacheKey = buildCacheKey('app.subjectAuthorized', { subjectType, subjectId, appId })

    try {
        // 先移除Cache
        await cache.removeCache(cacheKey)

        if (subjectType === 'profile') {
            const result = await deleteProfileAuthorizations(subjectId, appId)
            if (!result.status) return structuredReturn(false, result.code, result.message)
        } else {
            const result = await deleteUserAuthorizations(subjectId, appId)
            if (!result.status) return structuredReturn(false, result.code, result.message)
        }

        return structuredReturn(true, 200, 'Profile authorization revoked successfully')
    } catch (error) {
        return serviceErrorHandler(error, 'service/apps', 'Error revoking profile authorization for app')
    }
}
