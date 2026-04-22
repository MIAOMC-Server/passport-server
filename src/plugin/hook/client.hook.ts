// 正逐步废弃 client hook，后续将转移到 app hook。

import { signatureService } from '@service/signature.service'
import { currentTimestamp, parseTo, structuredResponse } from '@util/common.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

interface RequestHeader {
    'x-miaomc-passport-session': string
    'x-miaomc-client-name': string
    'x-miaomc-client-hash': string
    'x-miaomc-client-expires': number
}

// 只验证 client 信息，不处理 session token
export const clientHook = async (req: FastifyRequest<{ Headers: RequestHeader }>, reply: FastifyReply) => {
    logger.debug('hook/client', 'client hook triggered', { url: req.url, method: req.method })

    const clientName = req.headers['x-miaomc-client-name']
    const clientHash = req.headers['x-miaomc-client-hash']
    const parsedExpires = parseTo<number>('number', req.headers['x-miaomc-client-expires'])
    if (!parsedExpires.status || parsedExpires.data === undefined) {
        return reply.code(400).send(structuredResponse(false, 400, 'Invalid arguments'))
    }

    const clientExpires = parsedExpires.data as number

    if (!clientName || !clientHash || !clientExpires || clientExpires < currentTimestamp()) {
        return reply.code(400).send(structuredResponse(false, 400, 'Invalid arguments'))
    }

    const calcHashResult = await signatureService.verifyTokenRequest(clientName, clientExpires, clientHash)
    if (!calcHashResult.status || calcHashResult.code !== 200) {
        return reply.code(400).send(structuredResponse(false, 400, 'Invalid arguments'))
    }

    req.verifiedClient = { name: clientName, verified: true }
}
