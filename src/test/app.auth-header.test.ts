/* eslint-disable @typescript-eslint/no-explicit-any */
import { appHook } from '@plugin/hook/app.hook'
import { appAuthHeaderSchema } from '@schema/app.schema'
import { verifyAppSignature } from '@service/apps.service'
import { structuredReturn } from '@util/common.util'

jest.mock('@service/apps.service', () => ({
    verifyAppSignature: jest.fn()
}))

// getConfig.util 在导入期会读取 keys/private.key 并直接 process.exit，
// 单测里不需要真实密钥，直接替换掉日志模块即可切断这条导入链
jest.mock('@util/logger.util', () => ({
    logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}))

const validAppId = '8b6c1f9e-3d2a-4f5b-9c7d-1e2f3a4b5c6d'
const validNonce = 'a3f8c1d2-9e4b-4a7c-8f1d-2b3c4d5e6f70'
const validSignature = 'a'.repeat(64)
const validExpiredAt = String(Math.floor(Date.now() / 1000) + 60)

const makeReq = (headers: Record<string, string>, rawBody = '') =>
    ({ headers, rawBody, url: '/app/ticket/generate', method: 'POST' }) as any

const makeReply = () => {
    const reply: any = {}
    reply.code = jest.fn(() => reply)
    reply.send = jest.fn(() => reply)
    return reply
}

describe('appAuthHeaderSchema', () => {
    it('accepts a valid header set', () => {
        const result = appAuthHeaderSchema.safeParse({
            appId: validAppId,
            nonce: validNonce,
            expiredAt: validExpiredAt,
            signature: validSignature
        })
        expect(result.success).toBe(true)
    })

    it('rejects a non-UUID appId', () => {
        const result = appAuthHeaderSchema.safeParse({
            appId: 'not-a-uuid',
            nonce: validNonce,
            expiredAt: validExpiredAt,
            signature: validSignature
        })
        expect(result.success).toBe(false)
    })

    it('rejects a nonce containing a colon (Redis key separator)', () => {
        const result = appAuthHeaderSchema.safeParse({
            appId: validAppId,
            nonce: 'abc:lock:rotating',
            expiredAt: validExpiredAt,
            signature: validSignature
        })
        expect(result.success).toBe(false)
    })

    it('rejects a nonce shorter than 8 characters', () => {
        const result = appAuthHeaderSchema.safeParse({
            appId: validAppId,
            nonce: 'abc',
            expiredAt: validExpiredAt,
            signature: validSignature
        })
        expect(result.success).toBe(false)
    })

    it('rejects a millisecond timestamp (13 digits)', () => {
        const result = appAuthHeaderSchema.safeParse({
            appId: validAppId,
            nonce: validNonce,
            expiredAt: String(Date.now()),
            signature: validSignature
        })
        expect(result.success).toBe(false)
    })

    it('rejects a signature that is not 64 hex characters', () => {
        const result = appAuthHeaderSchema.safeParse({
            appId: validAppId,
            nonce: validNonce,
            expiredAt: validExpiredAt,
            signature: 'zzzz'
        })
        expect(result.success).toBe(false)
    })
})

describe('appHook header validation', () => {
    const mockVerify = verifyAppSignature as jest.Mock

    it('returns 400 without calling signature verification when headers are malformed', async () => {
        const reply = makeReply()
        const req = makeReq({
            'x-miaomc-app-id': validAppId,
            'x-miaomc-app-nonce': 'bad:nonce',
            'x-miaomc-signature-expired-at': validExpiredAt,
            'x-miaomc-signature': validSignature
        })

        await appHook(req, reply)

        expect(reply.code).toHaveBeenCalledWith(400)
        expect(mockVerify).not.toHaveBeenCalled()
        expect(req.app).toBeUndefined()
    })

    it('propagates 401 when the signature does not match', async () => {
        mockVerify.mockResolvedValueOnce(structuredReturn(false, 401, 'Invalid signature'))
        const reply = makeReply()
        const req = makeReq({
            'x-miaomc-app-id': validAppId,
            'x-miaomc-app-nonce': validNonce,
            'x-miaomc-signature-expired-at': validExpiredAt,
            'x-miaomc-signature': validSignature
        })

        await appHook(req, reply)

        expect(mockVerify).toHaveBeenCalledTimes(1)
        expect(reply.code).toHaveBeenCalledWith(401)
        expect(req.app).toBeUndefined()
    })

    it('attaches the validated app id on success', async () => {
        mockVerify.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
        const reply = makeReply()
        const req = makeReq({
            'x-miaomc-app-id': validAppId,
            'x-miaomc-app-nonce': validNonce,
            'x-miaomc-signature-expired-at': validExpiredAt,
            'x-miaomc-signature': validSignature
        })

        await appHook(req, reply)

        expect(mockVerify).toHaveBeenCalledTimes(1)
        expect(req.app).toEqual({ id: validAppId })
        expect(reply.code).not.toHaveBeenCalledWith(400)
    })
})
