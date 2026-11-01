import { appAuthHeaderSchema } from '@schema/app.schema'
import { verifyAppSignature } from '@service/apps.service'
import { convertToNumber, currentTimestamp, structuredResponse } from '@util/common.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

interface RequestHeader {
    'x-miaomc-app-id': string
    'x-miaomc-app-nonce': string
    'x-miaomc-signature-expired-at': string
    'x-miaomc-signature': string
}

/**
 * App 应用身份与签名校验钩子
 *
 * - **职责**: 验证接入应用（App）的 HMAC-SHA256 签名与防重放有效性
 * - **输入来源**: Headers (`x-miaomc-app-id`, `x-miaomc-app-nonce`, `x-miaomc-signature-expired-at`, `x-miaomc-signature`) + `req.rawBody`
 * - **挂载属性**: `req.app = { id: appId }`
 * - **拦截响应**: 头信息缺失/格式非法/时间偏差超限中断返回 `400`，签名无效中断返回 `401`
 */
export const appHook = async (req: FastifyRequest<{ Headers: RequestHeader }>, reply: FastifyReply) => {
    logger.debug('hook/app', 'app hook triggered', { url: req.url, method: req.method })

    const {
        'x-miaomc-app-id': appId,
        'x-miaomc-app-nonce': appNonce,
        'x-miaomc-signature-expired-at': expiredAt,
        'x-miaomc-signature': signature
    } = req.headers

    if (!appId || !appNonce || !expiredAt || !signature) {
        return reply.code(400).send(structuredResponse(false, 400, 'Missing required app authentication headers'))
    }

    // 校验请求头格式：这些值会被拼进 Redis key，必须在边界处限制字符集与长度
    const parsedHeader = appAuthHeaderSchema.safeParse({
        appId,
        nonce: appNonce,
        expiredAt,
        signature
    })

    if (!parsedHeader.success) {
        logger.warn('hook/app', 'Invalid app authentication header format', {
            issues: parsedHeader.error.issues.map((issue) => issue.message)
        })
        return reply.code(400).send(structuredResponse(false, 400, 'Invalid app authentication header format'))
    }

    // 后续一律使用校验后的值，避免原始字符串再次流入下游
    const safeAppId = parsedHeader.data.appId
    const safeNonce = parsedHeader.data.nonce
    const safeExpiredAt = parsedHeader.data.expiredAt
    const safeSignature = parsedHeader.data.signature

    const current = currentTimestamp()
    const expiredAtNum = convertToNumber(safeExpiredAt)

    // 验证 expiredAt 是否为有效的数字
    if (expiredAtNum === null) return reply.code(400).send(structuredResponse(false, 400, 'Invalid expiredAt header'))

    // 过期时间不能太远，防止重放攻击和过期数据被滥用
    if (expiredAtNum - current > 60 * 60)
        return reply.code(400).send(structuredResponse(false, 400, 'ExpiredAt value is too far in the future'))

    // 过期时间不能太早，允许 30 秒的时钟偏差容忍
    if (expiredAtNum < current - 30) return reply.code(400).send(structuredResponse(false, 400, 'Signature expired'))

    // 验证签名的有效性（使用原始 body 字符串，避免 JSON.stringify key 顺序歧义）
    const rawBody = req.rawBody ? (Buffer.isBuffer(req.rawBody) ? req.rawBody.toString('utf-8') : req.rawBody) : ''
    const verifyResult = await verifyAppSignature(
        { appId: safeAppId, appNonce: safeNonce, expiredAt: expiredAtNum, body: rawBody },
        safeSignature
    )
    // 透传 verifyAppSignature 的返回码：签名无效 401、过期或 nonce 重放 400、App 不存在 404、内部错误 500
    if (!verifyResult.status)
        return reply.code(verifyResult.code).send(structuredResponse(false, verifyResult.code, verifyResult.message))

    req.app = { id: safeAppId }
}
