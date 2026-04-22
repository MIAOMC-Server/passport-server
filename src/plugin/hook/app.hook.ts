import { APP_ACTIONS, AppActions } from '@passport-types/app.type'
import { verifyAppSignature } from '@service/apps.service'
import { structuredResponse } from '@util/common.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

interface RequestHeader {
    'x-miaomc-passport-session'?: string
    'x-miaomc-app-id': string
    'x-miaomc-app-nonce': string
    'x-miaomc-app-action': AppActions
    'x-miaomc-signature-expired-at': number
    'x-miaomc-signature': string
}

export const appHook = async (req: FastifyRequest<{ Headers: RequestHeader }>, reply: FastifyReply) => {
    logger.debug('hook/app', 'app hook triggered', { url: req.url, method: req.method })

    const {
        'x-miaomc-passport-session': session,
        'x-miaomc-app-id': appId,
        'x-miaomc-app-nonce': appNonce,
        'x-miaomc-app-action': appAction,
        'x-miaomc-signature-expired-at': expiredAt,
        'x-miaomc-signature': signature
    } = req.headers

    if (!appId || !appNonce || !appAction || !expiredAt || !signature) {
        return reply.code(400).send(structuredResponse(false, 400, 'Missing required app authentication headers'))
    }

    if (APP_ACTIONS.includes(appAction) === false)
        return reply.code(400).send(structuredResponse(false, 400, 'Invalid app action'))

    if (expiredAt < Math.floor(Date.now() / 1000))
        return reply.code(400).send(structuredResponse(false, 400, 'Signature expired'))

    const verifyResult = await verifyAppSignature({ appId, appNonce, appAction, expiredAt }, signature)
    if (!verifyResult.status) return reply.code(401).send(structuredResponse(false, 401, 'Invalid Signature'))

    req.app = { id: appId, action: appAction }
    if (session) req.app.sessionToken = session
}
