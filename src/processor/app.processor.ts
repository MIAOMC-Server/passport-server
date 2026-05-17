import { countAppListByUser } from '@repo/apps.repo'
import { cache } from '@repo/cache.repo'
import { TicketData } from '@schema/ticket.schema'
import { createApp, CreateAppParams, findApp, isProfileAuthorizedThisApp } from '@service/apps.service'
import { findIntrospect } from '@service/introspect.service'
import { PassportGuard } from '@service/passportguard.service'
import { SessionData } from '@service/session.service'
import { findTicket, generateTicket, revokeTicket } from '@service/ticket.service'
import { findUser } from '@service/user.service'
import { currentTimestamp, structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const processAppTicketInitialization = async (appId: string, redirectUrl: string) => {
    logger.debug('processor/app', 'Initializing app ticket', { appId })

    try {
        // 获取 App 信息
        const findAppResult = await findApp('id', appId)
        if (!findAppResult.status || !findAppResult.data) {
            logger.warn('processor/app', 'App not found during ticket initialization', { appId })
            return structuredReturn(false, findAppResult.code, findAppResult.message)
        }

        const expireAt = currentTimestamp() + 15 * 60 // Ticket 有效期为 15 分钟

        const ticketData = {
            appId,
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

        logger.info('processor/app', 'App ticket initialized successfully', { appId, ticket: ticketCreateResult.data })

        return structuredReturn(true, 200, 'Ticket initialized successfully', { ticket: ticketCreateResult.data })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error initializing app ticket')
    }
}

export const processAppTicketRedemption = async (ticket: string, appId: string) => {
    logger.debug('processor/app', 'Redeeming app ticket', { appId, ticket })
    // 防止并发和重复兑换，锁定 Ticket Redemption 过程
    const lockKey = `app:${appId}:ticket:${ticket}:lock`
    try {
        const lockResult = await cache.lock(lockKey, 30)
        if (!lockResult) {
            logger.warn('processor/app', 'Ticket redemption is currently being processed by another request', {
                appId,
                ticket
            })
            return structuredReturn(
                false,
                429,
                'Ticket redemption is currently being processed. Please try again later.'
            )
        }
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
        await cache.unlock(lockKey)
    }
}

export const processAppIntrospectRedeem = async (itToken: string, appId: string) => {
    logger.debug('processor/app', 'Redeeming app introspect token', { appId, itToken })

    try {
        const findIntrospectResult = await findIntrospect(itToken)
        if (!findIntrospectResult.status || !findIntrospectResult.data) {
            return structuredReturn(false, 500, 'Failed to fetch introspect data')
        }

        const introspectData = findIntrospectResult.data

        // 检查 Introspect Token 和 App 是否匹配
        if (introspectData.appId !== appId) {
            // PassportGuard 记录攻击行为：传入了非本App 生成的 IntrospectToken
            PassportGuard.count('app.introspect.unmatchedAppId')
            return structuredReturn(false, 403, 'Introspect token does not match the app')
        }

        // 检查用户是否授权了当前 App
        const isAuthorized = await isProfileAuthorizedThisApp(introspectData.profileId, appId)

        if (!isAuthorized.data?.authorized) {
            return structuredReturn(
                false,
                403,
                'Profile is not authorized for the app or authorization has been revoked'
            )
        }

        const findAppResult = await findApp('id', appId)
        if (!findAppResult.status || !findAppResult.data)
            return structuredReturn(false, findAppResult.code, findAppResult.message)

        if (!findAppResult.data.options.is_internal) introspectData.internalData = undefined

        return structuredReturn(true, 200, 'Introspect token is valid', { introspectData })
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

        return structuredReturn(true, 200, 'App created successfully', { app: createAppResult.data })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/app', 'Error processing app creation')
    }
}
