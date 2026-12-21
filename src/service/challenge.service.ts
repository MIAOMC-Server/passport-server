import { buildCacheKey } from '@passport-types/cache.type'
import { cache } from '@repo/cache.repo'
import { AuditService } from '@service/audit.service'
import { PassportGuard, RiskyLevel } from '@service/passportguard.service'
import { currentTimestamp, generateHex, structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { ipSubject } from '@util/ip.util'
import { lockOperation, unlockOperation } from '@util/lock.util'
import { logger } from '@util/logger.util'
import { createHash, randomUUID } from 'crypto'

const CHALLENGE_AUDIT_THROTTLE_TTL_SECONDS: Record<'required' | 'passed' | 'failed', number> = {
    required: 60,
    failed: 30,
    passed: 60
}

/**
 * 按 IP subject（IPv6 /64 归并）+ 事件类型在时间窗内去重写入挑战安全审计，防止高并发请求放大数据库写入。
 * 节流 key 写入失败或已存在时均跳过写入（fail-closed）。
 */
export const recordThrottledChallengeSecurityLog = async (
    event: 'required' | 'passed' | 'failed',
    normalizedIp: string,
    userAgent: string,
    level: RiskyLevel
): Promise<boolean> => {
    const subjectRes = ipSubject(normalizedIp)
    const subject = subjectRes.status && subjectRes.subject ? subjectRes.subject : normalizedIp
    const throttleKey = buildCacheKey('guard.challengeAuditThrottle', { ip: subject, event })
    const acquired = await cache.insertCache(throttleKey, 1, CHALLENGE_AUDIT_THROTTLE_TTL_SECONDS[event], true)
    if (!acquired) return false

    AuditService.recordSecurityLog({
        action: `security.passportGuard.request.challenge.${event}`,
        details: { ipAddress: normalizedIp, userAgent, level }
    })
    return true
}

interface ChallengeData {
    difficulty: number
    required: string
    createdAt: number
    expiredAt: number
}

interface ChallengePassData {
    bindIp: string
    createdAt: number
    expiredAt: number
}

const REDIS_KEY = {
    challenge: (challengeTicket: string) => buildCacheKey('challenge.pow', { ticket: challengeTicket }),
    challengePassKey: (passKey: string) => buildCacheKey('challenge.pass', { passKey })
}

export const createChallenge = async (difficulty: number = 4, expiresInSeconds: number = 30) => {
    logger.debug('service/challenge', 'Creating new challenge', { difficulty })

    const challengeTicket = generateHex(32)
    if (!challengeTicket.status || !challengeTicket.data)
        return structuredReturn(false, 500, 'Error generating random data for challenge')

    try {
        const required = '0'.repeat(difficulty)
        const current = currentTimestamp()
        const expiredAt = current + expiresInSeconds

        const challengeData: ChallengeData = {
            difficulty,
            required,
            createdAt: current,
            expiredAt: expiredAt
        }

        const insertResult = await cache.insertCache(
            REDIS_KEY.challenge(challengeTicket.data),
            challengeData,
            expiresInSeconds
        )

        if (!insertResult) return structuredReturn(false, 500, 'Error storing challenge in cache')

        return structuredReturn(true, 200, 'Challenge created successfully', {
            ticket: challengeTicket.data,
            required,
            expiredAt
        })
    } catch (error) {
        return serviceErrorHandler(error, 'service/challenge', 'Error creating challenge')
    }
}

export const createChallengePassKey = async (bindIp: string, expiresInSeconds: number = 600) => {
    logger.debug('service/challenge', 'Creating challenge pass key', { bindIp })
    try {
        const passKey = generateHex(32)
        if (!passKey.status || !passKey.data) return structuredReturn(false, 500, 'Error generating challenge pass key')

        const current = currentTimestamp()
        const expiredAt = current + expiresInSeconds

        const passData: ChallengePassData = {
            bindIp,
            createdAt: current,
            expiredAt
        }

        const insertResult = await cache.insertCache(
            REDIS_KEY.challengePassKey(passKey.data),
            passData,
            expiresInSeconds
        )

        if (!insertResult) return structuredReturn(false, 500, 'Error storing challenge pass key in cache')

        return structuredReturn(true, 200, 'Challenge pass key created successfully', {
            passKey: passKey.data,
            expiredAt
        })
    } catch (error) {
        return serviceErrorHandler(error, 'service/challenge', 'Error creating challenge pass key')
    }
}

export const verifyChallenge = async (challengeTicket: string, answer: number, bindIp: string) => {
    logger.debug('service/challenge', 'Verifying challenge answer', { challengeTicket })

    const lockKey = buildCacheKey('challenge.verify.lock', { ticket: challengeTicket })
    const lockToken = randomUUID()
    const lockAcquireResult = await lockOperation(
        lockKey,
        lockToken,
        10,
        'Challenge verification is already in progress.'
    )
    if (!lockAcquireResult.status) return lockAcquireResult

    try {
        // Passport Guard: 记录挑战验证尝试，过多失败会触发风控
        const guardDecision = await PassportGuard.evaluateAction('user.challenge.attempt')
        if (!guardDecision.allowed)
            return structuredReturn(false, 429, 'Too many challenge attempts. Please try again later.')

        const cacheKey = REDIS_KEY.challenge(challengeTicket)
        const challengeData = await cache.readCache<ChallengeData>(cacheKey)
        if (!challengeData) return structuredReturn(false, 404, 'Challenge not found or expired')

        const challengeText = `${challengeTicket}:${answer}`
        // 验证挑战
        const answerHash = createHash('sha256').update(challengeText).digest('hex')
        if (answerHash.slice(0, challengeData.difficulty) !== challengeData.required) {
            PassportGuard.count('user.challenge.wrongAnswer')
            return structuredReturn(false, 400, 'Incorrect answer to the challenge')
        }

        // 生成挑战通过的 PassKey
        const passKeyResult = await createChallengePassKey(bindIp)
        if (!passKeyResult.status || !passKeyResult.data)
            return structuredReturn(false, 500, 'Error generating challenge pass key')

        // 删除挑战数据
        await cache.removeCache(cacheKey)

        return structuredReturn(true, 200, 'Challenge verified successfully', {
            passKey: passKeyResult.data.passKey,
            expiredAt: passKeyResult.data.expiredAt
        })
    } catch (error) {
        return serviceErrorHandler(error, 'service/challenge', 'Error verifying challenge')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const findChallengePassKey = async (passKey: string, requestIp: string) => {
    logger.debug('service/challenge', 'Finding challenge pass key', { passKey })
    try {
        const cacheKey = REDIS_KEY.challengePassKey(passKey)
        const passData = await cache.readCache<ChallengePassData>(cacheKey)
        if (!passData) return structuredReturn(false, 404, 'Challenge pass key not found or expired')
        if (passData.expiredAt < currentTimestamp()) {
            await cache.removeCache(cacheKey)
            return structuredReturn(false, 404, 'Challenge pass key not found or expired')
        }
        if (passData.bindIp !== requestIp) {
            PassportGuard.count('user.challenge.unmatchedPassKeyIp')
            return structuredReturn(false, 400, 'Challenge pass key is not valid for this IP address')
        }
        return structuredReturn(true, 200, 'Challenge pass key is valid')
    } catch (error) {
        return serviceErrorHandler(error, 'service/challenge', 'Error finding challenge pass key')
    }
}
