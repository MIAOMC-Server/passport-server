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
 * Introspect Token 状态校验钩子
 *
 * @requires appHook 必须依赖 `appHook` 先行，需使用已挂载的 `req.app.id` 进行归属校验
 *
 * - **职责**: 验证第三方应用携带的 Introspect Token 的有效性、时效及 App 归属
 * - **依赖/前置**: **必须依赖 `appHook` 先行**，需使用已挂载的 `req.app.id` 进行归属校验
 * - **输入来源**: Header `x-miaomc-introspect`
 * - **挂载属性**: `req.introspect = { token, data }`（若未携带 Header 则置为 `undefined` 放行）
 * - **拦截响应**: Token 不存在/已过期/与当前 App ID 不匹配时中断返回 `400` 并撤销无效 Token，服务异常返回 `500`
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
    if (currentTimestamp() > data.metaData.expiredAt) {
        await revokeIntrospect(introspectToken)
        return reply.code(400).send(structuredResponse(false, 400, 'Invalid arguments'))
    }

    req.introspect = { token: introspectToken, data }
}
