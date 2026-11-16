import {
    processAppIntrospectRedeem,
    processAppIntrospectRequire,
    processAppTicketInitialization,
    processAppTicketRedemption,
    processSubjectAuthorize,
    processSubjectConsent,
    processSubjectFetch
} from '@processor/oauth.processor'
import {
    OAuthAuthorizeRequest,
    OAuthConsentRequest,
    OAuthIntrospectRequireRequest,
    OAuthSubjectsQuery,
    OAuthTicketInitializeRequest,
    OAuthTicketRedeemRequest
} from '@schema/oauth.schema'
import { PassportGuard } from '@service/passportguard.service'
import { structuredResponse } from '@util/common.util'
import { controllerErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

/**
 * @description 初始化临时 OAuth Ticket (Server-to-Server HMAC)
 */
export const initOAuthTicketHandler = async (
    req: FastifyRequest<{ Body: OAuthTicketInitializeRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/oauth', 'OAuth ticket initialization handler triggered', {
        url: req.url,
        method: req.method
    })

    logger.debug('controller/oauth', 'Initializing oauth ticket', { url: req.url, method: req.method })
    try {
        const { id } = req.app!
        const { redirect_url } = req.body

        if (!id) {
            PassportGuard.count('app.request.unauthorized')
            return reply.status(403).send(structuredResponse(false, 403, 'Request Unauthorized!'))
        }

        if (!redirect_url) {
            return reply.status(400).send(structuredResponse(false, 400, 'Redirect URL is required'))
        }

        const processResult = await processAppTicketInitialization(id, redirect_url)
        if (!processResult.status || !processResult.data) {
            return reply
                .status(processResult.code || 500)
                .send(
                    structuredResponse(
                        false,
                        processResult.code || 500,
                        processResult.message || 'Error initializing oauth ticket'
                    )
                )
        }

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'OAuth ticket initialized successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/oauth', 'Error initializing oauth ticket', reply)
    }
}

/**
 * @description 兑换 Ticket 为 Introspect Token (Server-to-Server HMAC)
 */
export const redeemOAuthTicketHandler = async (
    req: FastifyRequest<{ Body: OAuthTicketRedeemRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/oauth', 'Redeeming oauth ticket', { url: req.url, method: req.method })
    try {
        const { id } = req.app!
        const { ticket } = req.body

        if (!id) {
            PassportGuard.count('app.request.unauthorized')
            return reply.status(403).send(structuredResponse(false, 403, 'Request Unauthorized!'))
        }

        if (!ticket) {
            return reply.status(400).send(structuredResponse(false, 400, 'Ticket is required'))
        }

        const processResult = await processAppTicketRedemption(ticket, id)
        if (!processResult.status || !processResult.data) {
            return reply
                .status(processResult.code || 500)
                .send(
                    structuredResponse(
                        false,
                        processResult.code || 500,
                        processResult.message || 'Error redeeming oauth ticket'
                    )
                )
        }

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'OAuth ticket redeemed successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/oauth', 'Error redeeming oauth ticket', reply)
    }
}

/**
 * @description 使用 Introspect Token 兑换主体信息和投影裁剪后的 RequiredData (Server-to-Server HMAC + Introspect)
 */
export const redeemOAuthIntrospectHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('controller/oauth', 'Redeeming introspect token', { url: req.url, method: req.method })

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

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'Introspect token is valid', { introspectData, requiredData }))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/oauth', 'Error redeeming introspect token', reply)
    }
}

/**
 * @description 按需提取敏感扩展声明 (Server-to-Server HMAC + Introspect)
 */
export const requireOAuthIntrospectHandler = async (
    req: FastifyRequest<{ Body: OAuthIntrospectRequireRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/oauth', 'Requiring introspect claims', { url: req.url, method: req.method })

    const { id } = req.app!
    const { token: itToken, data: itData } = req.introspect || {}

    if (!id || !itToken || !itData) {
        PassportGuard.count('app.request.unauthorized')
        return reply.status(403).send(structuredResponse(false, 403, 'Request Unauthorized!'))
    }

    try {
        const processResult = await processAppIntrospectRequire(itToken, id, req.body.required)
        if (!processResult.status || !processResult.data) {
            return reply
                .status(processResult.code || 500)
                .send(structuredResponse(false, processResult.code || 500, processResult.message))
        }

        return reply.status(200).send(structuredResponse(true, 200, 'Claim resolved successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/oauth', 'Error requiring introspect claims', reply)
    }
}

/**
 * @description 获取当前 Ticket 对应的应用信息及当前用户可选主体列表 (网页端用户流)
 */
export const fetchOAuthSubjectsHandler = async (
    req: FastifyRequest<{ Querystring: OAuthSubjectsQuery }>,
    reply: FastifyReply
) => {
    logger.debug('controller/oauth', 'Fetching oauth subjects', { url: req.url, method: req.method })

    const sessionData = req.session!.data
    const { ticket } = req.query

    if (!ticket) {
        return reply.status(400).send(structuredResponse(false, 400, 'Ticket is required'))
    }

    try {
        const processResult = await processSubjectFetch(ticket, sessionData)
        if (!processResult.status || !processResult.data) {
            return reply
                .status(processResult.code || 500)
                .send(structuredResponse(false, processResult.code || 500, processResult.message, processResult.data))
        }

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'Subjects fetched successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/oauth', 'Error fetching oauth subjects', reply)
    }
}

/**
 * @description 用户授权 App 访问选定的主体 (网页端用户流)
 */
export const consentOAuthSubjectHandler = async (
    req: FastifyRequest<{ Body: OAuthConsentRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/oauth', 'Consenting oauth subject', { url: req.url, method: req.method })

    const sessionData = req.session!.data
    const { ticket, subject_id } = req.body

    if (!ticket || !subject_id) {
        return reply.status(400).send(structuredResponse(false, 400, 'Ticket and subject_id are required'))
    }

    try {
        const processResult = await processSubjectConsent(ticket, subject_id, sessionData)
        if (!processResult.status || !processResult.data) {
            return reply
                .status(processResult.code || 500)
                .send(structuredResponse(false, processResult.code || 500, processResult.message))
        }

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'Subject consented successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/oauth', 'Error consenting oauth subject', reply)
    }
}

/**
 * @description 最终确认授权主体并换取重定向跳转 (网页端用户流)
 */
export const authorizeOAuthSubjectHandler = async (
    req: FastifyRequest<{ Body: OAuthAuthorizeRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/oauth', 'Authorizing oauth subject', { url: req.url, method: req.method })

    const sessionData = req.session!.data
    const { ticket, subject_id } = req.body

    if (!ticket || !subject_id) {
        return reply.status(400).send(structuredResponse(false, 400, 'Ticket and subject_id are required'))
    }

    try {
        const processResult = await processSubjectAuthorize(ticket, subject_id, sessionData)
        if (!processResult.status || !processResult.data) {
            return reply
                .status(processResult.code || 500)
                .send(structuredResponse(false, processResult.code || 500, processResult.message))
        }

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'Subject authorized successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/oauth', 'Error authorizing oauth subject', reply)
    }
}
