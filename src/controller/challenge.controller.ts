import { ChallengeAnswerRequest } from '@schema/challenge.schema'
import { AuditService } from '@service/audit.service'
import { createChallenge, verifyChallenge as verifyChallengeAnswer } from '@service/challenge.service'
import { PassportGuard, RiskyLevel, riskyLevel } from '@service/passportguard.service'
import { currentTimestamp, structuredResponse } from '@util/common.util'
import { clearSecureCookie, readSecureCookie, setSecureCookie, SetSecureCookieConfig } from '@util/cookie.util'
import { controllerErrorHandler } from '@util/errorHandler'
import { normalizeIp } from '@util/ip.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export const getChallengeRequirement = async (req: FastifyRequest, reply: FastifyReply) => {
    try {
        let currentRiskyLevel: RiskyLevel | undefined = undefined
        const guardState = req.passportGuard

        if (guardState) currentRiskyLevel = guardState.level
        else currentRiskyLevel = riskyLevel.LOW

        const challengeMapping = {
            [riskyLevel.LOW]: { difficulty: 2, expiresInSeconds: 30 },
            [riskyLevel.MEDIUM]: { difficulty: 3, expiresInSeconds: 30 },
            [riskyLevel.HIGH]: { difficulty: 4, expiresInSeconds: 60 },
            [riskyLevel.CRITICAL]: { difficulty: 5, expiresInSeconds: 90 }
        }

        if (currentRiskyLevel === riskyLevel.NONE)
            return reply.send(structuredResponse(true, 200, 'No challenge required', { required: false }))

        // 创建挑战并返回挑战信息
        const challengeRequirement = challengeMapping[currentRiskyLevel]
        const createChallengeResult = await createChallenge(
            challengeRequirement.difficulty,
            challengeRequirement.expiresInSeconds
        )
        if (!createChallengeResult.status || !createChallengeResult.data)
            return reply
                .status(createChallengeResult.code || 500)
                .send(
                    structuredResponse(false, createChallengeResult.code || 500, 'Error creating challenge requirement')
                )

        const cookieOptions = {
            name: 'passport-challenge-ticket',
            value: createChallengeResult.data.ticket,
            maxAgeSec: 60
        } satisfies SetSecureCookieConfig

        setSecureCookie(reply, cookieOptions)

        return reply.send(
            structuredResponse(true, 200, 'Challenge required', {
                required: true,

                requirement: {
                    challengeTicket: createChallengeResult.data.ticket,
                    difficulty: challengeRequirement.difficulty,
                    expiresAt: createChallengeResult.data.expiredAt
                }
            })
        )
    } catch (error) {
        return controllerErrorHandler(
            error,
            'controller/challenge',
            'Error processing challenge requirement request',
            reply
        )
    }
}

export const verifyChallengeHandler = async (
    req: FastifyRequest<{ Body: ChallengeAnswerRequest }>,
    reply: FastifyReply
) => {
    const normalizeResult = normalizeIp(req.ip)
    if (!normalizeResult.status || !normalizeResult.data)
        return reply.status(500).send(structuredResponse(false, 500, 'internal error'))

    const normalizedIp = normalizeResult.data

    if (!req.body || req.body.answer === undefined || req.body.answer === null)
        return reply.status(400).send(structuredResponse(false, 400, 'Challenge answer is required'))

    const level = req.passportGuard?.level ?? riskyLevel.LOW
    const userAgent = req.headers['user-agent'] || 'unknown'

    try {
        const challengeTicket = readSecureCookie(req, 'passport-challenge-ticket')
        if (!challengeTicket) {
            AuditService.recordSecurityLog({
                action: 'security.passportGuard.request.challenge.failed',
                details: { ipAddress: normalizedIp, userAgent, level }
            })
            return reply.status(400).send(structuredResponse(false, 400, 'Challenge ticket not found or expired'))
        }

        const answer = Number(req.body.answer)
        if (isNaN(answer)) {
            AuditService.recordSecurityLog({
                action: 'security.passportGuard.request.challenge.failed',
                details: { ipAddress: normalizedIp, userAgent, level }
            })
            return reply.status(400).send(structuredResponse(false, 400, 'Challenge answer must be a number'))
        }

        const verifyResult = await verifyChallengeAnswer(challengeTicket, answer, normalizedIp)
        if (!verifyResult.status || !verifyResult.data) {
            logger.warn('controller/challenge', 'Challenge verification failed', {
                code: verifyResult.code,
                message: verifyResult.message
            })
            AuditService.recordSecurityLog({
                action: 'security.passportGuard.request.challenge.failed',
                details: { ipAddress: normalizedIp, userAgent, level }
            })
            return reply
                .status(verifyResult.code || 400)
                .send(structuredResponse(false, verifyResult.code || 400, verifyResult.message))
        }
        const maxAge = verifyResult.data.expiredAt - currentTimestamp()

        // 验证成功，下发 passKey cookie
        setSecureCookie(reply, {
            name: 'passport-challenge-passkey',
            value: verifyResult.data.passKey,
            maxAgeSec: maxAge
        })

        // 清除已消费的 challenge ticket cookie
        clearSecureCookie(reply, { name: 'passport-challenge-ticket' })

        // 清除当前 IP 的 challenge 要求，避免 passKey 过期前后重复质询
        await PassportGuard.clearChallengeRequirement(normalizedIp)

        AuditService.recordSecurityLog({
            action: 'security.passportGuard.request.challenge.passed',
            details: { ipAddress: normalizedIp, userAgent, level }
        })

        return reply.send(
            structuredResponse(true, 200, 'Challenge verified successfully', {
                verified: true,
                expiredAt: verifyResult.data.expiredAt
            })
        )
    } catch (error) {
        return controllerErrorHandler(
            error,
            'controller/challenge',
            'Error processing challenge verification request',
            reply
        )
    }
}
