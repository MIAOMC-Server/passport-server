import { AuditService } from '@service/audit.service'
import { ContextService } from '@service/context.service'
import { PassportGuard } from '@service/passportguard.service'
import { structuredResponse } from '@util/common.util'
import { logger } from '@util/logger.util'
import { randomUUID } from 'crypto'
import { FastifyReply, FastifyRequest } from 'fastify'

export const globalHook = (req: FastifyRequest, reply: FastifyReply, done: (err?: Error) => void) => {
    const userAgentHeader = req.headers['user-agent']
    const userAgent = Array.isArray(userAgentHeader) ? userAgentHeader[0] : userAgentHeader
    const requestId = randomUUID()
    reply.header('X-MIAOMC-Passport-Request', requestId)

    ContextService.runInGlobalContext(
        {
            ipAddress: req.ip,
            userAgent: userAgent ?? '',
            operatorId: undefined,
            userId: undefined,
            profileId: undefined,
            isAdminOperation: false,
            challengeEnabled: true,
            challengeVerified: false,
            requestId
        },
        async () => {
            try {
                const guardState = await PassportGuard.getGuardState(req.ip)
                req.passportGuard = guardState

                if (guardState.banned) {
                    logger.warn('hook/global', 'Blocked request from banned IP', { ip: req.ip, requestId })

                    AuditService.recordSecurityLog({
                        action: 'security.passportGuard.request.blockedByIp',
                        details: { ipAddress: req.ip, userAgent: userAgent ?? '', level: guardState.level },
                        requestId
                    })

                    return reply
                        .status(429)
                        .send(
                            structuredResponse(
                                false,
                                429,
                                'Too many suspicious activities detected from this IP, please try again later',
                                { requestId }
                            )
                        )
                }
                done()
            } catch (err) {
                logger.error('hook/global', 'Error in global hook', err)
                done(err as Error)
            }
        }
    )
}
