import { structuredResponse } from '@util/common.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export const sessionRequiredHook = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('hook/sessionRequired', 'Session required hook triggered', { url: req.url, method: req.method })

    const currentSession = req.session
    //判断当前 req 是否携带 session
    if (!currentSession?.token || !currentSession?.data)
        return reply.status(401).send(structuredResponse(false, 401, 'Login required'))
}
