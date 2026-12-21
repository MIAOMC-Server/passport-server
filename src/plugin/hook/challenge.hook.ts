import { AuditService } from '@service/audit.service'
import { findChallengePassKey } from '@service/challenge.service'
import { ContextService } from '@service/context.service'
import { structuredResponse } from '@util/common.util'
import { clearSecureCookie, readSecureCookie } from '@util/cookie.util'
import { normalizeIp } from '@util/ip.util'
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

/**
 * PassportGuard 人机质询校验钩子
 *
 * - **职责**: 当 PassportGuard 判定当前 IP 需要人机质询时，校验 passKey 有效性
 * - **输入来源**: Cookie `passport-challenge-passkey` + `req.ip` + `req.passportGuard`
 * - **作用范围**: 全局 preHandler，可在路由级别设置 `req.challenge = { enabled: false }` 豁免
 * - **上下文**: 校验成功后更新 `ContextService.setGlobalContext({ challengeVerified: true })`
 * - **拦截响应**: 需质询但 Cookie 缺失或校验失败时，直接接管底层响应发送自定义 `999 CHALLENGE REQUIRED` 状态码
 */
export const challengeHook = async (req: FastifyRequest, reply: FastifyReply) => {
    // 子路由可通过 addHook('onRequest', (req) => { req.challenge = { enabled: false } }) 关闭
    const challengeEnabled = req.challenge?.enabled !== false
    ContextService.setGlobalContext({ challengeEnabled })

    if (!challengeEnabled) {
        return
    }

    // 先检查是否启用挑战，启用后再规格化 IP 地址
    const normalizeResult = normalizeIp(req.ip)
    if (!normalizeResult.status || !normalizeResult.data)
        return reply.status(500).send(structuredResponse(false, 500, 'internal error'))
    const normalizedIp = normalizeResult.data

    const guardState = req.passportGuard

    if (!guardState?.requiresChallenge) {
        return
    }

    logger.debug('hook/challenge', 'Challenge verification required for current request', {
        url: req.url,
        method: req.method,
        ip: normalizedIp,
        level: guardState.level
    })

    // 读取 passKey cookie
    const passKey = readSecureCookie(req, 'passport-challenge-passkey')
    if (!passKey) {
        logger.debug('hook/challenge', 'No challenge passKey cookie found, returning 999')
        AuditService.recordSecurityLog({
            action: 'security.passportGuard.request.challenge.required',
            details: {
                ipAddress: normalizedIp,
                userAgent: req.headers['user-agent'] || 'unknown',
                level: guardState.level
            }
        })
        return sendChallenge999(reply)
    }

    // 验证 passKey 有效性 + IP 绑定
    const passKeyResult = await findChallengePassKey(passKey, normalizedIp)
    if (!passKeyResult.status) {
        logger.debug('hook/challenge', 'Challenge passKey validation failed, returning 999', {
            message: passKeyResult.message
        })
        clearSecureCookie(reply, { name: 'passport-challenge-passkey' })
        AuditService.recordSecurityLog({
            action: 'security.passportGuard.request.challenge.required',
            details: {
                ipAddress: normalizedIp,
                userAgent: req.headers['user-agent'] || 'unknown',
                level: guardState.level
            }
        })
        return sendChallenge999(reply)
    }

    ContextService.setGlobalContext({ challengeVerified: true })
}
