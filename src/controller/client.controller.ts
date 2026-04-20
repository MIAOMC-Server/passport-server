// TODO：Audit Service 相关的 action 字段值需要修改为正确的值

import { processClientExchange } from '@processor/client.processor'
import { IntrospectExchange } from '@schema/client.schema'
import { AuditService } from '@service/audit.service'
import { findSessionData } from '@service/session.service'
import { findTicket, revokeTicket } from '@service/ticket.service'
import { structuredResponse } from '@util/common.util'
import { appConfig } from '@util/getConfig.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export const introspectExchangeHandler = async (
    req: FastifyRequest<{ Body: IntrospectExchange }>,
    reply: FastifyReply
) => {
    logger.info('controller/client', 'Introspect exchange endpoint called')

    const {
        client_name: clientName,
        client_redirect: clientRedirect,
        session_token: sessionToken,
        profile_id: profileId,
        need_ticket: needTicket
    } = req.body

    if (!req.verifiedClient?.verified)
        return reply.status(401).send(structuredResponse(false, 401, 'message.client.not_verified'))

    if (!req.body || !sessionToken)
        return reply.status(400).send(structuredResponse(false, 400, 'message.client.invalid_request'))

    try {
        const readSession = await findSessionData(sessionToken)
        if (!readSession.status || !readSession.data)
            return reply.status(401).send(structuredResponse(false, 401, 'message.client.invalid_session'))

        const processResult = await processClientExchange(
            needTicket,
            sessionToken,
            clientName,
            clientRedirect,
            profileId || undefined
        )

        if (!processResult.status || !processResult.data) {
            await AuditService.recordAudit({
                action: 'client_introspect_exchange_failed',
                details: { clientName, sessionToken: '******', error: 'Exchange failed' },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown',
                userId: readSession.data.user_id
            })
            return reply.status(500).send(structuredResponse(false, 500, 'message.client.exchange_failed'))
        }

        if (processResult.code === 300 && typeof processResult.data === 'object' && 'ticket' in processResult.data) {
            await AuditService.recordAudit({
                action: 'client_introspect_exchange_profile_selection_required',
                details: { clientName, redirectUrl: clientRedirect },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown',
                userId: readSession.data.user_id
            })
            return reply.status(300).send(
                structuredResponse(
                    processResult.status,
                    300,
                    processResult.message || 'message.client.profile_selection_required',
                    {
                        direct_to: `${appConfig('DOMAIN', 'string') as string}/profile/select?ticket=${processResult.data?.ticket}`
                    }
                )
            )
        }

        await AuditService.recordAudit({
            action: 'client_introspect_exchange_success',
            details: { clientName, profileId },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'] || 'unknown',
            userId: readSession.data.user_id
        })

        let responseData

        // 判断是否为字符串（introspect token）还是对象（profile 等信息）
        if (typeof processResult.data === 'string') {
            responseData = { introspect_token: processResult.data }
        } else {
            responseData = processResult.data
        }

        return reply
            .status(processResult.code)
            .send(
                structuredResponse(
                    processResult.status,
                    200,
                    processResult.message || 'message.client.exchange_success',
                    responseData
                )
            )
    } catch (error) {
        logger.error('controller/client', 'Error in introspect exchange endpoint', { error })
        reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}

export const ticketRedeemHandler = async (req: FastifyRequest<{ Body: { ticket: string } }>, reply: FastifyReply) => {
    logger.info('controller/client', 'Ticket redeem endpoint called')
    const { ticket } = req.body
    if (!req.verifiedClient?.verified)
        return reply.status(401).send(structuredResponse(false, 401, 'message.client.not_verified'))

    if (!ticket) return reply.status(400).send(structuredResponse(false, 400, 'message.client.invalid_request'))

    try {
        const redeemResult = await findTicket(ticket)

        if (!redeemResult.status || !redeemResult.data) {
            await AuditService.recordAudit({
                action: 'client_ticket_redeem_failed',
                details: { ticket, reason: redeemResult.message || 'redeem_failed' },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown'
            })
            return reply.status(500).send(structuredResponse(false, 500, 'message.client.ticket.redeem_failed'))
        }

        if (redeemResult.data.client_name !== req.verifiedClient.name) {
            await AuditService.recordAudit({
                action: 'client_ticket_redeem_mismatch',
                details: {
                    ticket,
                    expectedClient: redeemResult.data.client_name,
                    actualClient: req.verifiedClient.name
                },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown',
                userId: redeemResult.data.user_id,
                playerId: redeemResult.data.profile_id || undefined
            })
            return reply.status(403).send(structuredResponse(false, 403, 'message.client.ticket.mismatch'))
        }

        await revokeTicket(ticket)

        await AuditService.recordAudit({
            action: 'client_ticket_redeem_success',
            details: { ticket, clientName: req.verifiedClient.name },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'] || 'unknown',
            userId: redeemResult.data.user_id,
            playerId: redeemResult.data.profile_id || undefined
        })

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'message.client.ticket.redeemed', redeemResult.data))
    } catch (error) {
        logger.error('controller/client', 'Error in ticket redeem endpoint', { error })
        reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}
