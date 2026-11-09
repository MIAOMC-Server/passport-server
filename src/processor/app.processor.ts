import { buildCacheKey } from '@passport-types/cache.type'
import { countAppListByUser } from '@repo/apps.repo'
import {
    createApp,
    CreateAppParams,
    findApp,
    isAppBelongToUser,
    isProfileAuthorizedThisApp,
    removeApp,
    transferAppOwnership
} from '@service/apps.service'
import { AuditService } from '@service/audit.service'
import { verifyPasswd } from '@service/auth.service'
import { editIntrospect, findIntrospect } from '@service/introspect.service'
import { sendOTPEmail, verifyOTP } from '@service/mailer.service'
import { PassportGuard } from '@service/passportguard.service'
import { syncPlayerGroupFromServer } from '@service/player.service'
import { findProfileWithPlayer } from '@service/profile.service'
import { SessionData } from '@service/session.service'
import { findTicket, generateTicket, revokeTicket, TicketData } from '@service/ticket.service'
import { findUser } from '@service/user.service'
import { currentTimestamp, normalizeSingleUrl, structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { appConfig } from '@util/getConfig.util'
import { lockOperation, unlockOperation } from '@util/lock.util'
import { logger } from '@util/logger.util'
import { AppScopes, resolveScopeData } from '@util/scope.util'
import { randomUUID } from 'crypto'

const BASE_URL: string = appConfig('DOMAIN', 'string', 'https://passport.miaomc.cn') as string
const PASSPORT_AUTHORIZE_URL = `${BASE_URL.endsWith('/') ? BASE_URL.slice(0, -1) : BASE_URL}/authorize?ticket={ticket}`

export const processAppTicketInitialization = async (appId: string, redirectUrl: string) => {
    logger.debug('processor/app', 'Initializing app ticket', { appId })

    try {
        // 获取 App 信息
        const findAppResult = await findApp(appId)
        if (!findAppResult.status || !findAppResult.data) {
            logger.warn('processor/app', 'App not found during ticket initialization', { appId })
            return structuredReturn(false, findAppResult.code, findAppResult.message)
        }

        // 校验 redirectUrl 是否在 App 的 callbackUrls 中（callbackUrls 已在入库时 normalize）
        const appCallbackUrls = findAppResult.data.callbackUrls
        if (appCallbackUrls.length === 0) return structuredReturn(false, 400, 'App has no registered callback URLs')

        const normalizedRedirectUrlResult = normalizeSingleUrl(redirectUrl)
        if (!normalizedRedirectUrlResult.status) return structuredReturn(false, 400, 'Invalid redirect URL provided')

        if (!appCallbackUrls.includes(normalizedRedirectUrlResult.data))
            return structuredReturn(false, 400, 'Provided redirect URL is not registered for this app')

        // 生成 Ticket
        const expireAt = currentTimestamp() + 15 * 60 // Ticket 有效期为 15 分钟

        const ticketData = {
            appId,
            subjectType: findAppResult.data.subjectType,
            expireAt,
            redirectUrl,
            isProcessed: false,
            allowRedeem: false
        } satisfies TicketData

        const ticketCreateResult = await generateTicket(ticketData)
        if (!ticketCreateResult.status || !ticketCreateResult.data) {
            logger.error('processor/app', 'Failed to generate ticket', { appId, error: ticketCreateResult })
            return structuredReturn(false, ticketCreateResult.code, 'Failed to generate ticket')
        }

        const redirectTo = PASSPORT_AUTHORIZE_URL.replace('{ticket}', ticketCreateResult.data)

        logger.info('processor/app', 'App ticket initialized successfully', {
            appId,
            ticket: '[REDACTED]'
        })

        return structuredReturn(true, 200, 'Ticket initialized successfully', {
            ticket: ticketCreateResult.data,
            redirectTo
        })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error initializing app ticket')
    }
}

export const processAppTicketRedemption = async (ticket: string, appId: string) => {
    logger.debug('processor/app', 'Redeeming app ticket', { appId, ticket })
    // 防止并发和重复兑换，锁定 Ticket Redemption 过程
    const lockKey = buildCacheKey('app.ticket.redeem.lock', { appId, ticket })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        60,
        'Ticket redemption is currently being processed. Please try again later.'
    )
    if (!lockResult.status) return lockResult
    try {
        const current = currentTimestamp()
        const findTicketResult = await findTicket(ticket)
        if (!findTicketResult.status || !findTicketResult.data) {
            logger.warn('processor/app', 'Ticket not found during redemption', { appId, ticket })
            return structuredReturn(false, findTicketResult.code, findTicketResult.message)
        }

        const ticketData = findTicketResult.data

        // 理论上，这段逻辑不会触发，因为 findTicket 已经验证了，但是此处保留冗余
        if (current > ticketData.expireAt) {
            logger.warn('processor/app', 'Ticket has expired during redemption', { appId, ticket })
            return structuredReturn(false, 410, 'Ticket has expired')
        }

        if (ticketData.appId !== appId) {
            logger.warn('processor/app', 'Ticket does not belong to the specified app', { appId, ticket })
            return structuredReturn(false, 403, 'Ticket does not belong to the specified app')
        }

        if (!ticketData.allowRedeem || !ticketData.isProcessed) {
            logger.warn('processor/app', 'Ticket is not ready for redemption', {
                appId,
                ticket,
                allowRedeem: ticketData.allowRedeem,
                isProcessed: ticketData.isProcessed
            })
            return structuredReturn(false, 400, 'Ticket is not ready for redemption')
        }

        const revokeTicketResult = await revokeTicket(ticket)
        if (!revokeTicketResult.status) {
            logger.error('processor/app', 'Failed to revoke ticket', { appId, ticket, error: revokeTicketResult })
            return structuredReturn(false, 500, 'Failed to redeem ticket')
        }

        return structuredReturn(true, 200, 'Ticket redeemed successfully', { ticketData })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error redeeming app ticket')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

/**
 * @todo 这个函数可能存在性能问题，因为每一次都会查询 PGSQL，现阶段暂时不优化了
 * 如果需要去除这个 isProfileAuthorizedThisApp 的话，就需要处理用户 撤销 App
 * 授权后的现存 Introspect 逻辑，可能会增加复杂度
 */
export const processAppIntrospectRedeem = async (itToken: string, appId: string) => {
    logger.debug('processor/app', 'Redeeming app introspect token', { appId, itToken })

    try {
        const findIntrospectResult = await findIntrospect(itToken)
        if (!findIntrospectResult.status || !findIntrospectResult.data) {
            return structuredReturn(false, 404, 'Failed to fetch introspect data')
        }

        const introspectData = findIntrospectResult.data

        // 检查 Introspect Token 和 App 是否匹配
        if (introspectData.appId !== appId) {
            // PassportGuard 记录攻击行为：传入了非本App 生成的 IntrospectToken
            PassportGuard.count('app.introspect.unmatchedAppId')
            return structuredReturn(false, 403, 'Introspect token does not match the app')
        }

        // 检查用户是否授权了当前 App（使用原始 profileId 而非 pairwise ID）

        // NOTE: 目前每次 redeem 都会实时查库确认授权关系，确保用户在撤销授权（Revoke）时秒级即时生效。
        // 若未来第三方验证量激增遇到数据库读性能瓶颈，可在此处平滑演进为基于 Redis 的 Revocation 时间戳或 Token 映射集合做纯内存拦截。
        const isAuthorized = await isProfileAuthorizedThisApp(
            introspectData.internalData?.originalProfileId || introspectData.profileId,
            appId
        )

        if (!isAuthorized.data?.authorized) {
            return structuredReturn(
                false,
                403,
                'Profile is not authorized for the app or authorization has been revoked'
            )
        }

        // 尝试和服务器同步玩家身份信息
        const playerUUID = introspectData.internalData.profileAssociatedPlayer.uuid
        const syncPlayerResult = await syncPlayerGroupFromServer(playerUUID)
        if (!syncPlayerResult.status || !syncPlayerResult.data) {
            logger.error('processor/app', 'Failed to sync player data during introspect redemption', {
                appId,
                itToken,
                playerUUID,
                error: syncPlayerResult
            })
            // 同步玩家数据失败不应阻止兑换流程，但记录日志以便调查
            AuditService.recordAudit({
                action: 'system.process.error',
                details: {
                    type: 'remoteServiceError',
                    scope: 'processor/app.processAppIntrospectRedeem',
                    errorMessage: 'Failed to sync player data during introspect redemption',
                    context: { appId, itToken, playerUUID }
                }
            })
        }

        // 服务器侧已修改了 玩家的 Group 信息，此处执行修改 Introspect Token 中的 profileRole 字段，使其与服务器数据保持一致，避免因数据不一致导致的授权失败
        if (syncPlayerResult.data && syncPlayerResult.data !== introspectData.profileRole) {
            await editIntrospect(itToken, {
                profileRole: syncPlayerResult.data,
                internalData: {
                    ...introspectData.internalData,
                    profileAssociatedPlayer: {
                        ...introspectData.internalData?.profileAssociatedPlayer,
                        role: syncPlayerResult.data
                    }
                }
            })
            introspectData.profileRole = syncPlayerResult.data
        }
        const findAppResult = await findApp(appId)
        if (!findAppResult.status || !findAppResult.data)
            return structuredReturn(false, findAppResult.code, findAppResult.message)

        const appData = findAppResult.data
        const { internalData } = introspectData

        // 根据 App scopes 运行时构建 requiredData
        const [userResult, profileResult] = await Promise.all([
            findUser('id', internalData.userId),
            findProfileWithPlayer(internalData.originalProfileId)
        ])

        let requiredData: Record<string, unknown> = {}
        if (userResult.status && userResult.data && profileResult.status && profileResult.data?.player) {
            const { player, ...profileFields } = profileResult.data
            requiredData = resolveScopeData(appData.scopes as AppScopes[], {
                user: userResult.data,
                profile: profileFields,
                player
            })
        } else {
            logger.warn('processor/app', 'Failed to resolve scope data for introspect', {
                appId,
                userStatus: userResult.status,
                profileStatus: profileResult.status
            })
            return structuredReturn(false, 500, 'Failed to resolve required data for introspect token')
        }

        const { internalData: _, ...introspectPayload } = introspectData

        return structuredReturn(true, 200, 'Introspect token is valid', {
            introspectData: introspectPayload,
            requiredData
        })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error redeeming app introspect token')
    }
}

export const processAppCreate = async (sessionData: SessionData, appData: CreateAppParams) => {
    logger.debug('processor/app', 'Processing app creation', { userId: sessionData.userId, appData })

    if (!sessionData.isPrimary) return structuredReturn(false, 403, 'Only primary accounts can create apps')

    try {
        const findUserResult = await findUser('id', sessionData.userId)
        if (!findUserResult.status || !findUserResult.data)
            return structuredReturn(false, findUserResult.code, findUserResult.message)
        const userData = findUserResult.data

        if (userData.globalRole === 'MEMBER')
            return structuredReturn(false, 403, 'Your account does not have permission to create apps')

        const countExistingAppsResult = await countAppListByUser(sessionData.userId)
        if (!countExistingAppsResult.status || !countExistingAppsResult.data)
            return structuredReturn(false, countExistingAppsResult.code, countExistingAppsResult.message)

        if (countExistingAppsResult.data.count >= 5)
            return structuredReturn(
                false,
                403,
                'You have reached the maximum number of apps you can create. Please delete existing apps before creating new ones.'
            )

        const createAppResult = await createApp(appData, sessionData.userId)
        if (!createAppResult.status || !createAppResult.data)
            return structuredReturn(false, createAppResult.code, createAppResult.message)

        const { appId, secret } = createAppResult.data
        return structuredReturn(true, 200, 'App created successfully', { appId, secret })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error processing app creation')
    }
}

export const processAppTransfer = async (
    sessionData: SessionData,
    appId: string,
    target: { type: 'email' | 'userId'; value: string },
    password: string
) => {
    logger.debug('processor/app', 'Processing app transfer', { userId: sessionData.userId, appId, target })

    const lockKey = buildCacheKey('app.transfer.lock', { appId })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(lockKey, lockToken, 30, 'App transfer is already in progress.')
    if (!lockResult.status) return lockResult

    try {
        const isAppBelongToUserResult = await isAppBelongToUser(appId, sessionData.userId)
        if (!isAppBelongToUserResult.status || !isAppBelongToUserResult.data?.isBelongToUser)
            return structuredReturn(
                false,
                isAppBelongToUserResult.code || 403,
                isAppBelongToUserResult.message || 'You do not have permission to transfer this app'
            )

        let targetUserId: string | null = null
        let targetUserData: { globalRole: string } | null = null

        if (target.type === 'email') {
            const findUserResult = await findUser('email', target.value)
            if (!findUserResult.status || !findUserResult.data)
                return structuredReturn(
                    false,
                    findUserResult.code || 404,
                    findUserResult.message || 'Target user not found with the provided email'
                )
            targetUserId = findUserResult.data.id
            targetUserData = findUserResult.data
        } else {
            const findUserResult = await findUser('id', target.value)
            if (!findUserResult.status || !findUserResult.data)
                return structuredReturn(
                    false,
                    findUserResult.code || 404,
                    findUserResult.message || 'Target user not found with the provided user ID'
                )
            targetUserId = findUserResult.data.id
            targetUserData = findUserResult.data
        }

        if (!targetUserData) return structuredReturn(false, 404, 'Target user not found')
        if (targetUserData.globalRole === 'MEMBER')
            return structuredReturn(false, 403, 'Target user does not have permission to own apps')

        // 验证密码
        const verifyPasswdResult = await verifyPasswd('id', sessionData.userId, password)
        if (!verifyPasswdResult.status || !verifyPasswdResult.data)
            return structuredReturn(
                false,
                verifyPasswdResult.code || 400,
                verifyPasswdResult.message || 'Invalid password'
            )

        // 执行转移
        const transferResult = await transferAppOwnership(appId, targetUserId)
        if (!transferResult.status || !transferResult.data)
            return structuredReturn(
                false,
                transferResult.code || 500,
                transferResult.message || 'Failed to transfer app ownership'
            )

        return structuredReturn(true, 200, 'App ownership transferred successfully')
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error processing app transfer')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const processAppDelete = async (sessionData: SessionData, appId: string, OTP?: string) => {
    logger.debug('processor/app', 'Processing app deletion', { userId: sessionData.userId, appId })

    if (OTP) OTP = OTP.trim()

    try {
        const findAppResult = await findApp(appId)
        if (!findAppResult.status || !findAppResult.data)
            return structuredReturn(false, findAppResult.code, findAppResult.message)

        const appData = findAppResult.data
        // 验证用户对 App 的所有权
        if (appData.createdByUserId !== sessionData.userId)
            return structuredReturn(false, 403, 'You do not have permission to delete this app')

        const findUserResult = await findUser('id', sessionData.userId)
        if (!findUserResult.status || !findUserResult.data)
            return structuredReturn(false, findUserResult.code, findUserResult.message)

        const userData = findUserResult.data

        // 如果没有 OTP 启动发件流程
        if (!OTP) {
            const sendResult = await sendOTPEmail(userData.email, 'user.userAppDelete.OTP', 5)
            if (!sendResult.status)
                return structuredReturn(false, sendResult.code || 500, sendResult.message || 'Failed to send OTP email')

            return structuredReturn(
                true,
                202,
                'OTP email sent successfully. Please check your email and provide the OTP to proceed with app deletion.',
                { sentOTP: true }
            )
        }

        // 验证 OTP
        const verifyOTPResult = await verifyOTP(userData.email, 'user.userAppDelete.OTP', OTP)
        if (!verifyOTPResult.status)
            return structuredReturn(
                false,
                verifyOTPResult.code || 400,
                verifyOTPResult.message || 'Invalid or expired OTP'
            )

        // 执行删除
        const deleteResult = await removeApp(appId)
        if (!deleteResult.status)
            return structuredReturn(false, deleteResult.code || 500, deleteResult.message || 'Failed to delete app')

        return structuredReturn(true, 200, 'App deleted successfully')
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error processing app deletion')
    }
}
