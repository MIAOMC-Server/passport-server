import { processIntrospectTokenReading } from '@processor/introspect.processor'
import { AuditService } from '@service/audit.service'
import { rotateIntrospectToken } from '@service/introspect.service'
import { structuredResponse } from '@util/common.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

/** 
TODO: 设计一个基于HMAC和Ticket机制的Introspect流程，确保安全性和效率
 
设计流程：App -(HMAC)-> PassportEndpoint -(Ticket)-> App -> User(With Ticket) -> PassportUserInterface -(Direct)-> App -(HMAC)-> PassportEndpoint(Introspect) -> App

1. App向PassportEndpoint发送请求，携带HMAC签名，PassportEndpoint验证签名后返回一个Ticket
2. App使用这个Ticket向PassportUserInterface发送请求，PassportUserInterface验证Ticket后返回用户信息
3. App需要验证用户信息时，携带HMAC签名和之前获得的Ticket向PassportEndpoint的Introspect接口发送请求，PassportEndpoint验证签名和Ticket后返回用户信息

注意事项：
- HMAC签名需要包含请求的URL、方法、时间戳等信息，以防止重放攻击
- Ticket应该有过期时间，并且只能使用一次，使用后立即失效
- Introspect接口需要验证Ticket的有效性，并且只返回必要的用户信息，避免泄露敏感数据
*/

export const introspectReadHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.info('controller/introspect', 'Introspect endpoint called')

    const { token, data } = req.introspect || {}

    try {
        if (!token || !data) {
            reply.status(400).send(structuredResponse(false, 400, 'message.introspect.missing_token'))
            return
        }

        const processedIntrospectToken = await processIntrospectTokenReading(token)
        if (!processedIntrospectToken.status || !processedIntrospectToken.data) {
            await AuditService.recordAudit({
                action: 'introspect_read_failed',
                details: { reason: processedIntrospectToken.message || 'processing_error' },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown',
                userId: data.user_id,
                playerId: data.profile?.profile_uuid
            })
            return reply.code(500).send(structuredResponse(false, 500, 'message.introspect.processing_error'))
        }

        await AuditService.recordAudit({
            action: 'introspect_read_success',
            details: { needRotate: processedIntrospectToken.data.need_rotate },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'] || 'unknown',
            userId: data.user_id,
            playerId: data.profile?.profile_uuid
        })

        return reply.status(200).send(
            structuredResponse(true, 200, 'message.introspect.valid', {
                introspect: token,
                ...processedIntrospectToken.data
            })
        )
    } catch (error) {
        logger.error('controller/introspect', 'Error in introspect endpoint', { error })
        reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}

export const introspectRotateHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.info('controller/introspect', 'Introspect rotate endpoint called', { url: req.url, method: req.method })

    const { token, data } = req.introspect || {}

    try {
        if (!token || !data) {
            reply.status(400).send(structuredResponse(false, 400, 'message.introspect.missing_token'))
            return
        }

        if (!data.need_rotate) {
            reply.status(400).send(structuredResponse(false, 400, 'message.introspect.rotate.not_needed'))
            return
        }

        const rotateResult = await rotateIntrospectToken(token)
        if (!rotateResult.status || !rotateResult.data || rotateResult.code !== 200) {
            await AuditService.recordAudit({
                action: 'introspect_rotate_failed',
                details: { reason: rotateResult.message || 'rotate_failed' },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown',
                userId: data.user_id,
                playerId: data.profile?.profile_uuid
            })
            reply.status(500).send(structuredResponse(false, 500, 'message.introspect.rotate.failed'))
            return
        }

        await AuditService.recordAudit({
            action: 'introspect_rotate_success',
            details: { needRotate: true },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'] || 'unknown',
            userId: data.user_id,
            playerId: data.profile?.profile_uuid
        })

        reply.status(200).send(
            structuredResponse(true, 200, 'message.introspect.rotate.success', {
                introspect: rotateResult.data
            })
        )
        return
    } catch (error) {
        logger.error('controller/introspect', 'Error in introspect rotate endpoint', { error })
        reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}
