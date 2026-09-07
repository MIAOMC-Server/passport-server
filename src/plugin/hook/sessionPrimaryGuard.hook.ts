import { structuredResponse } from '@util/common.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export const sessionPrimaryGuardHook = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('hook/sessionPrimaryGuard', 'Session primary guard hook triggered', {
        url: req.url,
        method: req.method
    })

    const currentSession = req.session

    if (!currentSession?.token || !currentSession?.data)
        return reply.status(401).send(structuredResponse(false, 401, 'Login required', { hook: 'sessionPrimaryGuard' }))

    if (!currentSession.data.isPrimary)
        return reply.status(403).send(
            structuredResponse(false, 403, 'Primary session required, elevate current session before proceeding', {
                hook: 'sessionPrimaryGuard'
            })
        )
}
