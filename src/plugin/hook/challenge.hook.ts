import { findChallengePassKey } from '@service/challenge.service'
import { ContextService } from '@service/context.service'
import { structuredResponse } from '@util/common.util'
import { clearSecureCookie, readSecureCookie } from '@util/cookie.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

/**
 * 绕过 Fastify 对 HTTP 状态码的校验 (100-599)，
 * 直接通过底层 raw response 发送 999 自定义状态码。
 * 使用 hijack() 通知 Fastify 已接管响应，确保 onResponse 等生命周期钩子正常触发。
 */
const sendChallenge999 = (reply: FastifyReply) => {
    const body = JSON.stringify(structuredResponse(false, 999, 'CHALLENGE REQUIRED'))
    reply.hijack()
    reply.raw.writeHead(999, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(body)
    })
    reply.raw.end(body)
}

export const challengeHook = async (req: FastifyRequest, reply: FastifyReply) => {
    // 子路由可通过 addHook('onRequest', (req) => { req.challenge = { enabled: false } }) 关闭
    const challengeEnabled = req.challenge?.enabled !== false
    ContextService.setGlobalContext({ challengeEnabled })

    if (!challengeEnabled) {
        return
    }

    const guardState = req.passportGuard

    if (!guardState?.requiresChallenge) {
        return
    }

    logger.debug('hook/challenge', 'Challenge verification required for current request', {
        url: req.url,
        method: req.method,
        ip: req.ip,
        level: guardState.level
    })

    // 读取 passKey cookie
    const passKey = readSecureCookie(req, 'passport-challenge-passkey')
    if (!passKey) {
        logger.debug('hook/challenge', 'No challenge passKey cookie found, returning 999')
        return sendChallenge999(reply)
    }

    // 验证 passKey 有效性 + IP 绑定
    const passKeyResult = await findChallengePassKey(passKey, req.ip)
    if (!passKeyResult.status) {
        logger.debug('hook/challenge', 'Challenge passKey validation failed, returning 999', {
            message: passKeyResult.message
        })
        clearSecureCookie(reply, { name: 'passport-challenge-passkey' })
        return sendChallenge999(reply)
    }

    ContextService.setGlobalContext({ challengeVerified: true })
}
