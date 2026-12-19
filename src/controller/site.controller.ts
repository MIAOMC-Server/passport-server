import { findPublicSiteConfigs } from '@service/site.service'
import { structuredResponse } from '@util/common.util'
import { controllerErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export const getPublicSiteConfigsHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('controller/site', 'Received public site configs fetch request', {
        url: req.url,
        method: req.method
    })

    try {
        const result = await findPublicSiteConfigs()
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/site', 'Error fetching public site configs', reply)
    }
}
