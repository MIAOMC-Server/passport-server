import { AuditService } from '@service/audit.service'
import { findIntrospect, revokeIntrospect } from '@service/introspect.service'
import { PassportGuard } from '@service/passportguard.service'
import { currentTimestamp, structuredResponse } from '@util/common.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

interface IntrospectHeader {
    'x-miaomc-introspect': string
}

/**
 * Introspect Hook - 用于处理与 Introspect Token 相关的逻辑
 * @abstract Hook 必须依赖 appHook 已经验证并挂载了 req.app 否则 Hook 无法正常工作
 */
export const introspectHook = async (req: FastifyRequest<{ Headers: IntrospectHeader }>, reply: FastifyReply) => {
    logger.debug('hook/introspect', 'Introspect hook triggered', { url: req.url, method: req.method })

    if (!req.headers['x-miaomc-introspect']) {
        req.introspect = undefined
        return
    }

    const introspectToken = req.headers['x-miaomc-introspect']

    // 依赖 appHook 已挂载的 req.app
    const appId = req.app!.id

    // Introspect Token 状态获取
    const { status, code, message, data } = await findIntrospect(introspectToken)

    // 若获取失败或无数据则清除 Introspect Token
    if (!status || !data) {
        if (code === 500) {
            return reply.code(code).send(structuredResponse(false, code, message || 'Internal Server Error'))
        }

        await revokeIntrospect(introspectToken)
        return reply.code(code).send(structuredResponse(false, code, message || 'Invalid arguments'))
    }

    // 判断 app ID 是否一致
    if (data.appId !== appId) {
        AuditService.recordSecurityLog({
            action: 'security.dangerouslyRequest.app.introspectNotGenerateByThisApp',
            details: { appId }
        })
        PassportGuard.count('app.introspect.unmatchedAppId')
        return reply.code(400).send(structuredResponse(false, 400, 'App ID mismatch'))
    }

    // 如果introspect token过期则清除introspect token
    if (currentTimestamp() > data.expiredAt) {
        await revokeIntrospect(introspectToken)
        return reply.code(400).send(structuredResponse(false, 400, 'Invalid arguments'))
    }

    req.introspect = { token: introspectToken, data }
}
