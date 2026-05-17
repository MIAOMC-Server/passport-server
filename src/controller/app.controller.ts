import {
    processAppCreate,
    processAppIntrospectRedeem,
    processAppTicketInitialization,
    processAppTicketRedemption
} from '@processor/app.processor'
import { AppInitializeTicketRequest, AppRedeemTicketRequest, CreateAppRequest } from '@schema/app.schema'
import { CreateAppParams, findAppListByUser } from '@service/apps.service'
import { PassportGuard } from '@service/passportguard.service'
import { structuredResponse } from '@util/common.util'
import { controllerErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export const InitializeAppTicketHandler = async (
    req: FastifyRequest<{ Body: AppInitializeTicketRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/app', 'Initializing app ticket', { url: req.url, method: req.method })
    try {
        const { id: appId } = req.app!
        const { redirect_url: redirectUrl } = req.body

        if (!appId) {
            logger.warn('controller/app', 'App ID is missing in request context')
            PassportGuard.count('app.request.unauthorized')
            return reply.status(403).send(structuredResponse(false, 403, 'Request Unauthorized!'))
        }

        if (!redirectUrl) {
            logger.warn('controller/app', 'Redirect URL is missing in request body')
            return reply.status(400).send(structuredResponse(false, 400, 'Redirect URL is required'))
        }

        const processResult = await processAppTicketInitialization(appId, redirectUrl)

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
        const { id: appId } = req.app!
        const { ticket } = req.body

        if (!appId) {
            logger.warn('controller/app', 'App ID is missing in request context')
            PassportGuard.count('app.request.unauthorized')
            return reply.status(403).send(structuredResponse(false, 403, 'Request Unauthorized!'))
        }

        if (!ticket) {
            logger.warn('controller/app', 'Ticket is missing in request body')
            return reply.status(400).send(structuredResponse(false, 400, 'Ticket is required'))
        }

        const processResult = await processAppTicketRedemption(ticket, appId)

        if (!processResult.status || !processResult.data)
            return reply.status(500).send(structuredResponse(false, 500, 'Error redeeming app ticket'))

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'App ticket redeemed successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error redeeming app ticket', reply)
    }
}

export const appIntrospectRedeemHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('controller/app', 'Introspecting app ticket', { url: req.url, method: req.method })

    const { id: appId } = req.app!
    const { token: itToken, data: itData } = req.introspect || {}

    if (!appId || !itToken || !itData) {
        PassportGuard.count('app.request.unauthorized')

        return reply.status(403).send(structuredResponse(false, 403, 'Request Unauthorized!'))
    }

    try {
        const processResult = await processAppIntrospectRedeem(itToken, appId)
        if (!processResult.status || !processResult.data) {
            return reply
                .status(processResult.code || 500)
                .send(structuredResponse(false, processResult.code || 500, processResult.message))
        }

        const { introspectData } = processResult.data

        // 检查通过 返回 Introspect TokenData
        return reply.status(200).send(structuredResponse(true, 200, 'Introspect token is valid', { introspectData }))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error introspecting app ticket', reply)
    }
}

export const createAppHandler = async (req: FastifyRequest<{ Body: CreateAppRequest }>, reply: FastifyReply) => {
    logger.debug('controller/app', 'Creating app', { url: req.url, method: req.method })

    const { session } = req
    const sessionData = session?.data
    if (!sessionData || !sessionData.userId)
        return reply.status(403).send(structuredResponse(false, 403, 'Request Unauthorized!'))

    if (!req.body.name || !req.body.url || !req.body.description)
        return reply.status(400).send(structuredResponse(false, 400, 'Name, URL and Description are required'))

    const appData = {
        name: req.body.name.trim(),
        description: req.body.description.trim() ?? '',
        url: req.body.url.trim(),
        iconURL: req.body.iconURL?.trim()
    } satisfies CreateAppParams

    try {
        const processResult = await processAppCreate(sessionData, appData)
        if (!processResult.status || !processResult.data) {
            return reply
                .status(processResult.code || 500)
                .send(structuredResponse(false, processResult.code || 500, processResult.message))
        }

        return reply
            .status(201)
            .send(structuredResponse(true, 201, 'App created successfully', { app: processResult.data }))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/app', 'Error creating app', reply)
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
