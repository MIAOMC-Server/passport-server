import { processPlayerBind } from '@processor/bind.processor'
import { PlayerBind, playerBindSchema } from '@schema/bind.schema'
import { AuditService } from '@service/audit.service'
import { objectToSnakeCase, omitDeepKeys, structuredResponse } from '@util/common.util'
import { setSecureCookie, SetSecureCookieConfig } from '@util/cookie.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

/* TODO：新用户或已有账户绑定后
    1. 记录审计日志，区分新用户绑定和已有账户绑定 [x]
    2. 直接颁发 Session Token，允许用户继续后续操作，无需再次登录 []
    3. 如用户已经登陆，但选择绑定，可直接执行操作，无需求用户再次输入密码验证 []
*/
export const playerBindHandler = async (req: FastifyRequest<{ Body: PlayerBind }>, reply: FastifyReply) => {
    logger.debug('controller/bind', 'Received player bind request')
    if (req.bind?.token == null)
        return reply.status(400).send(structuredResponse(false, 400, 'message.bind.token_missing'))

    try {
        const processPayload = playerBindSchema.parse(req.body)

        const bindResult = await processPlayerBind(processPayload, req.bind.token, req.session?.data)

        if (!bindResult.status) {
            const code = bindResult.code
            const responseCode = code >= 400 && code < 600 ? 400 : 500

            await AuditService.recordAudit({
                action: 'bind_player_failed',
                details: {
                    type: processPayload.type,
                    playerUUID: processPayload.player.uuid,
                    playerName: processPayload.player.name,
                    reason: bindResult.message || 'player_bind_failed'
                },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown',
                userId: req.session?.data.user_id,
                playerId: processPayload.player.uuid
            })

            return reply
                .status(responseCode)
                .send(structuredResponse(false, responseCode, bindResult.message || 'message.bind.player_bind_failed'))
        }

        if (
            processPayload.type === 'existing' &&
            bindResult.data &&
            'sessionToken' in bindResult.data &&
            bindResult.data.sessionToken
        ) {
            const cookieOptions: SetSecureCookieConfig = {
                name: 'passport-session',
                value: bindResult.data.sessionToken
            }
            setSecureCookie(reply, cookieOptions)
        }
        const exclude = ['sessionToken', 'createdAt', 'updatedAt', 'deletedAt'] as const
        const safeData = omitDeepKeys(bindResult.data, exclude)
        const toSnakeCase = objectToSnakeCase(safeData)

        await AuditService.recordAudit({
            action: 'bind_player_success',
            details: {
                type: processPayload.type,
                playerUUID: processPayload.player.uuid,
                playerName: processPayload.player.name
            },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'] || 'unknown',
            userId: req.session?.data.user_id,
            playerId: processPayload.player.uuid
        })

        return reply
            .status(200)
            .send(
                structuredResponse(true, 200, bindResult.message || 'message.bind.player_bind_successful', toSnakeCase)
            )
    } catch (error) {
        logger.error('controller/bind', 'Error processing player bind request', error)
        return reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}
