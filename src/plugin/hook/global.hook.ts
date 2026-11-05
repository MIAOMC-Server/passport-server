import { AuditService } from '@service/audit.service'
import { ContextService } from '@service/context.service'
import { PassportGuard } from '@service/passportguard.service'
import { structuredResponse } from '@util/common.util'
import { normalizeIp } from '@util/ip.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'
import { v7 as uuidv7 } from 'uuid'

/**
 * 全局前置处理钩子 (onRequest)
 *
 * - **职责**: 初始化全链路 Request ID 与异步请求上下文 (ALS)，执行 PassportGuard IP 封禁拦截
 * - **输入来源**: `req.ip`、Header `user-agent`
 * - **挂载属性**: `reply` 响应头注入 `X-MIAOMC-Passport-Request`，初始化 `ContextService.enterWith(...)`，挂载 `req.passportGuard`
 * - **拦截响应**: IP 处于封禁状态时直接中断并返回 `429 Too Many Requests`
 */
export const globalHook = async (req: FastifyRequest, reply: FastifyReply) => {
    const userAgentHeader = req.headers['user-agent']
    const userAgent = Array.isArray(userAgentHeader) ? userAgentHeader[0] : userAgentHeader
    const requestId = uuidv7()
    reply.header('X-MIAOMC-Passport-Request', requestId)

    const ipNormalizeResult = normalizeIp(req.ip)
    if (!ipNormalizeResult.status || !ipNormalizeResult.data) {
        logger.warn('hook/global', 'Invalid IP address format', { ip: req.ip, requestId })
        AuditService.recordAudit({
            action: 'system.process.error',
            details: {
                type: 'processError',
                scope: 'hook/globalHook.globalHook',
                errorMessage: 'unable to resolve usr ip',
                context: {
                    path: 'req.path'
                }
            },
            requestId: requestId
        })
        return reply.code(500).send(structuredResponse(false, 500, 'internal error', { requestId }))
    }

    const normalizedIp = ipNormalizeResult.data

    // 使用 enterWith 而非 run，让 ALS 上下文覆盖整个请求生命周期
    // （onRequest → preHandler → route handler → onSend）
    // 每个 HTTP 请求来自独立的 I/O 事件，拥有独立的异步上下文，不会产生并发污染
    ContextService.enterWith({
        ipAddress: normalizedIp || req.ip,
        userAgent: userAgent ?? '',
        operatorId: undefined,
        userId: undefined,
        profileId: undefined,
        isAdminOperation: false,
        challengeEnabled: true,
        challengeVerified: false,
        requestId
    })

    const guardState = await PassportGuard.getGuardState(normalizedIp)
    req.passportGuard = guardState

    if (guardState.banned) {
        logger.warn('hook/global', 'Blocked request from banned IP', { ip: normalizedIp, requestId })

        AuditService.recordSecurityLog({
            action: 'security.passportGuard.request.blockedByIp',
            details: { ipAddress: normalizedIp, userAgent: userAgent ?? '', level: guardState.level },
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
}
