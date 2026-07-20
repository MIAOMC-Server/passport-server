import {
    processAppCreate,
    processAppDelete,
    processAppIntrospectRedeem,
    processAppTicketInitialization,
    processAppTicketRedemption,
    processAppTransfer
} from '@processor/app.processor'
import { UpdateAppParams } from '@repo/apps.repo'
import {
    AppCreateRequest,
    AppDeleteRequest,
    AppEditRequest,
    AppInitializeTicketRequest,
    AppPairwiseResolveMaskRequest,
    AppReadTicketQuery,
    AppRedeemTicketRequest,
    AppTransferRequest
} from '@schema/app.schema'
import {
    CreateAppParams,
    editApp,
    findApp,
    findAppListByUser,
    isAppBelongToUser,
    rotateAppSecret
} from '@service/apps.service'
import { findRealEmailByPairwiseId } from '@service/pairwise.service'
import { PassportGuard } from '@service/passportguard.service'
import { findTicket } from '@service/ticket.service'
import { normalizeCallbackUrls, structuredResponse } from '@util/common.util'
import { controllerErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'
import { AppScopes, verifyAppScopes } from '@util/scope.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export const InitializeAppTicketHandler = async (
    req: FastifyRequest<{ Body: AppInitializeTicketRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/app', 'Initializing app ticket', { url: req.url, method: req.method })
    try {
        const { id } = req.app!
        const { redirect_url } = req.body

        if (!id) {
            logger.warn('controller/app', 'App ID is missing in request context')
            PassportGuard.count('app.request.unauthorized')
            return reply.status(403).send(structuredResponse(false, 403, 'Request Unauthorized!'))
        }

        if (!redirect_url) {
            logger.warn('controller/app', 'Redirect URL is missing in request body')
            return reply.status(400).send(structuredResponse(false, 400, 'Redirect URL is required'))
        }

        const processResult = await processAppTicketInitialization(id, redirect_url)

        if (!processResult.status || !processResult.data)
            return reply
                .status(processResult.code || 500)
                .send(structuredResponse(false, 500, 'Error initializing app ticket'))

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'App ticket initialized successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error initializing app ticket', reply)
    }
}

export const RedeemAppTicketHandler = async (
    req: FastifyRequest<{ Body: AppRedeemTicketRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/app', 'Redeeming app ticket', { url: req.url, method: req.method })
    try {
        const { id } = req.app!
        const { ticket } = req.body

        if (!id) {
            logger.warn('controller/app', 'App ID is missing in request context')
            PassportGuard.count('app.request.unauthorized')
            return reply.status(403).send(structuredResponse(false, 403, 'Request Unauthorized!'))
        }

        if (!ticket) {
            logger.warn('controller/app', 'Ticket is missing in request body')
            return reply.status(400).send(structuredResponse(false, 400, 'Ticket is required'))
        }

        const processResult = await processAppTicketRedemption(ticket, id)

        if (!processResult.status || !processResult.data)
            return reply
                .status(processResult.code)
                .send(
                    structuredResponse(false, processResult.code, processResult.message || 'Error redeeming app ticket')
                )

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'App ticket redeemed successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error redeeming app ticket', reply)
    }
}

export const appIntrospectRedeemHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('controller/app', 'Introspecting app ticket', { url: req.url, method: req.method })

    const { id } = req.app!
    const { token: itToken, data: itData } = req.introspect || {}

    if (!id || !itToken || !itData) {
        PassportGuard.count('app.request.unauthorized')

        return reply.status(403).send(structuredResponse(false, 403, 'Request Unauthorized!'))
    }

    try {
        const processResult = await processAppIntrospectRedeem(itToken, id)
        if (!processResult.status || !processResult.data) {
            return reply
                .status(processResult.code || 500)
                .send(structuredResponse(false, processResult.code || 500, processResult.message))
        }

        const { introspectData, requiredData } = processResult.data

        // 检查通过 返回 Introspect TokenData 和基于 scope 的 requiredData
        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'Introspect token is valid', { introspectData, requiredData }))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error introspecting app ticket', reply)
    }
}

export const createAppHandler = async (req: FastifyRequest<{ Body: AppCreateRequest }>, reply: FastifyReply) => {
    logger.debug('controller/app', 'Creating app', { url: req.url, method: req.method })

    const { session } = req
    const sessionData = session?.data
    if (!sessionData || !sessionData.userId)
        return reply.status(403).send(structuredResponse(false, 403, 'Request Unauthorized!'))

    if (!req.body.name || !req.body.url || !req.body.description)
        return reply.status(400).send(structuredResponse(false, 400, 'Name, URL and Description are required'))

    const verifyScopesResult = verifyAppScopes(req.body.scopes as AppScopes[])
    if (!verifyScopesResult) return reply.status(400).send(structuredResponse(false, 400, 'Invalid scopes provided'))

    const appScopes = (req.body.scopes as AppScopes[]) || []

    const callbackUrls = req.body.callback_urls || []

    const appData = {
        name: req.body.name.trim(),
        description: req.body.description.trim() ?? '',
        url: req.body.url.trim(),
        iconURL: req.body.icon_url?.trim(),
        pairwise: req.body.pairwise ?? false,
        scopes: appScopes,
        callbackUrls
    } satisfies CreateAppParams

    try {
        const processResult = await processAppCreate(sessionData, appData)
        if (!processResult.status || !processResult.data) {
            return reply
                .status(processResult.code || 500)
                .send(structuredResponse(false, processResult.code || 500, processResult.message))
        }

        return reply.status(201).send(structuredResponse(true, 201, 'App created successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error creating app', reply)
    }
}

// 该函数不需要验证与用户的关系，仅为一次性登录凭证的查询接口，用于查询 App 信息和授权内容。
export const readAppTicketHandler = async (
    req: FastifyRequest<{ Querystring: AppReadTicketQuery }>,
    reply: FastifyReply
) => {
    logger.debug('controller/app', 'Reading app info via ticket', { url: req.url, method: req.method })

    const { session } = req
    if (!session || !session.data) return reply.status(401).send(structuredResponse(false, 401, 'Request Unauthorized'))

    const { ticket } = req.query
    if (!ticket) return reply.status(400).send(structuredResponse(false, 400, 'Ticket is required'))

    try {
        const ticketResult = await findTicket(ticket)
        if (!ticketResult.status || !ticketResult.data)
            return reply
                .status(ticketResult.code || 404)
                .send(structuredResponse(false, ticketResult.code || 404, ticketResult.message || 'Ticket not found'))

        const appId = ticketResult.data.appId
        const appResult = await findApp(appId)
        if (!appResult.status || !appResult.data)
            return reply
                .status(appResult.code || 404)
                .send(structuredResponse(false, appResult.code || 404, appResult.message || 'App not found'))

        const safeApp = {
            id: appResult.data.id,
            name: appResult.data.name,
            appUrl: appResult.data.appUrl,
            description: appResult.data.description,
            appIcon: appResult.data.appIcon,
            scopes: appResult.data.scopes
        } satisfies Partial<typeof appResult.data>

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'App info retrieved successfully', { app: safeApp }))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error reading app info via ticket', reply)
    }
}

export const listAppHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('controller/app', 'Listing apps', { url: req.url, method: req.method })

    const { session } = req
    const sessionData = session?.data
    if (!sessionData || !sessionData.userId)
        return reply.status(403).send(structuredResponse(false, 403, 'Request Unauthorized!'))

    try {
        // 正常只允许创建5个应用，所以默认20条已经足够了，暂时不提供分页参数
        const findResult = await findAppListByUser(sessionData.userId, 0, 20)
        if (!findResult.status || !findResult.data)
            return reply
                .status(findResult.code || 500)
                .send(structuredResponse(false, findResult.code || 500, findResult.message))

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'Apps listed successfully', { apps: findResult.data }))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error listing apps', reply)
    }
}

export const appPairwiseResolveMaskHandler = async (
    req: FastifyRequest<{ Querystring: AppPairwiseResolveMaskRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/app', 'Resolving pairwise identifier mask')
    if (!req.app || !req.app.id) return reply.status(403).send(structuredResponse(false, 403, 'Request Unauthorized!'))
    if (!req.query.pairwise_id) return reply.status(400).send(structuredResponse(false, 400, 'Pairwise ID is required'))

    try {
        const resolveResult = await findRealEmailByPairwiseId(req.query.pairwise_id)

        if (!resolveResult.status || !resolveResult.data)
            return reply
                .status(resolveResult.code || 404)
                .send(structuredResponse(false, resolveResult.code || 404, resolveResult.message || 'Mask not found'))

        const resolveData = resolveResult.data

        // Ensure the pairwise belongs to the requesting app
        if (resolveData.appId !== req.app!.id) {
            logger.warn('controller/app', 'App attempted to resolve a pairwise that belongs to another app', {
                requesterApp: req.app!.id,
                pairwiseAppId: resolveData.appId,
                pairwiseId: req.query.pairwise_id
            })
            return reply.status(403).send(structuredResponse(false, 403, 'Request Unauthorized!'))
        }

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'Real email resolved successfully', { email: resolveData.realEmail }))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error resolving pairwise identifier mask', reply)
    }
}

export const appEditHandler = async (
    req: FastifyRequest<{ Body: AppEditRequest; Params: { appId: string } }>,
    reply: FastifyReply
) => {
    logger.debug('controller/app', 'Editing app', { url: req.url, method: req.method })

    const { session } = req
    const sessionData = session?.data
    if (!sessionData || !sessionData.userId)
        return reply.status(401).send(structuredResponse(false, 401, 'Request Unauthorized!'))

    const { appId } = req.params
    if (!appId) return reply.status(400).send(structuredResponse(false, 400, 'App ID is required'))

    const patchData = req.body.app_patch
    try {
        const isAppBelongToUserResult = await isAppBelongToUser(appId, sessionData.userId)
        if (!isAppBelongToUserResult.status || !isAppBelongToUserResult.data?.isBelongToUser)
            return reply
                .status(isAppBelongToUserResult.code || 403)
                .send(structuredResponse(false, isAppBelongToUserResult.code || 403, isAppBelongToUserResult.message))

        const toCamelCaseBody = {
            name: patchData.name,
            description: patchData.description,
            appURL: patchData.app_url,
            iconURL: patchData.icon_url
        } satisfies UpdateAppParams['info']

        let normalizedCallbackUrls: string[] | undefined
        if (patchData.callback_urls) {
            const normalizeResult = normalizeCallbackUrls(patchData.callback_urls)
            if (!normalizeResult.status)
                return reply.status(400).send(structuredResponse(false, 400, 'Invalid callback URL provided'))
            normalizedCallbackUrls = normalizeResult.data
        }

        const editResult = await editApp(appId, { info: toCamelCaseBody, callbackUrls: normalizedCallbackUrls })
        if (!editResult.status)
            return reply
                .status(editResult.code || 500)
                .send(structuredResponse(false, editResult.code || 500, editResult.message || 'Failed to edit app'))

        return reply.status(200).send(structuredResponse(true, 200, 'App edited successfully', editResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error editing app', reply)
    }
}

export const appTransferHandler = async (
    req: FastifyRequest<{ Body: AppTransferRequest; Params: { appId: string } }>,
    reply: FastifyReply
) => {
    logger.debug('controller/app', 'Transferring app ownership', { url: req.url, method: req.method })

    const { session } = req
    const sessionData = session?.data
    if (!sessionData || !sessionData.userId)
        return reply.status(401).send(structuredResponse(false, 401, 'Request Unauthorized!'))

    const { appId } = req.params
    if (!appId) return reply.status(400).send(structuredResponse(false, 400, 'App ID is required'))

    const { target, password } = req.body
    if (!target || !password)
        return reply.status(400).send(structuredResponse(false, 400, 'Target identifier and password are required'))

    try {
        const transferResult = await processAppTransfer(sessionData, appId, target, password)
        if (!transferResult.status)
            return reply
                .status(transferResult.code || 500)
                .send(
                    structuredResponse(
                        false,
                        transferResult.code || 500,
                        transferResult.message || 'Failed to transfer app ownership'
                    )
                )

        return reply.status(200).send(structuredResponse(true, 200, 'App ownership transferred successfully'))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error transferring app ownership', reply)
    }
}

export const appRotateSecretHandler = async (
    req: FastifyRequest<{ Params: { appId: string } }>,
    reply: FastifyReply
) => {
    logger.debug('controller/app', 'Rotating app secret', { url: req.url, method: req.method })
    const { session } = req
    const sessionData = session?.data
    if (!sessionData || !sessionData.userId)
        return reply.status(401).send(structuredResponse(false, 401, 'Request Unauthorized!'))

    const { appId } = req.params
    if (!appId) return reply.status(400).send(structuredResponse(false, 400, 'App ID is required'))

    try {
        const isAppBelongToUserResult = await isAppBelongToUser(appId, sessionData.userId)
        if (!isAppBelongToUserResult.status || !isAppBelongToUserResult.data?.isBelongToUser)
            return reply
                .status(isAppBelongToUserResult.code || 403)
                .send(structuredResponse(false, isAppBelongToUserResult.code || 403, isAppBelongToUserResult.message))

        const rotateResult = await rotateAppSecret(appId)
        if (!rotateResult.status)
            return reply
                .status(rotateResult.code || 500)
                .send(
                    structuredResponse(
                        false,
                        rotateResult.code || 500,
                        rotateResult.message || 'Failed to rotate app secret'
                    )
                )

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'App secret rotated successfully', rotateResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error rotating app secret', reply)
    }
}

export const appDeleteHandler = async (
    req: FastifyRequest<{ Body: AppDeleteRequest; Params: { appId: string } }>,
    reply: FastifyReply
) => {
    logger.debug('controller/app', 'Deleting app', { url: req.url, method: req.method })

    const { session } = req
    const sessionData = session?.data
    if (!sessionData || !sessionData.userId)
        return reply.status(401).send(structuredResponse(false, 401, 'Request Unauthorized!'))

    const { appId } = req.params
    if (!appId) return reply.status(400).send(structuredResponse(false, 400, 'App ID is required'))

    try {
        const deleteResult = await processAppDelete(sessionData, appId, req.body?.otp)
        if (!deleteResult.status)
            return reply
                .status(deleteResult.code || 500)
                .send(
                    structuredResponse(false, deleteResult.code || 500, deleteResult.message || 'Failed to delete app')
                )

        return reply
            .status(deleteResult.code || 200)
            .send(
                structuredResponse(
                    deleteResult.status,
                    deleteResult.code || 200,
                    deleteResult.message || 'App deleted successfully',
                    deleteResult.data
                )
            )
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error deleting app', reply)
    }
}

export const readAppHandler = async (req: FastifyRequest<{ Params: { appId: string } }>, reply: FastifyReply) => {
    logger.debug('controller/app', 'Reading app info', { url: req.url, method: req.method })

    const { session } = req
    const sessionData = session?.data
    if (!sessionData || !sessionData.userId)
        return reply.status(401).send(structuredResponse(false, 401, 'Request Unauthorized!'))

    const { appId } = req.params
    if (!appId) return reply.status(400).send(structuredResponse(false, 400, 'App ID is required'))

    try {
        const isAppOwner = await isAppBelongToUser(appId, sessionData.userId)
        if (!isAppOwner.status || !isAppOwner.data?.isBelongToUser)
            return reply
                .status(isAppOwner.code || 403)
                .send(structuredResponse(false, isAppOwner.code || 403, isAppOwner.message || 'Request Unauthorized'))

        const appResult = await findApp(appId)
        if (!appResult.status || !appResult.data)
            return reply
                .status(appResult.code || 404)
                .send(structuredResponse(false, appResult.code || 404, appResult.message || 'App not found'))

        return reply.status(200).send(structuredResponse(true, 200, 'App info retrieved successfully', appResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error reading app info', reply)
    }
}
