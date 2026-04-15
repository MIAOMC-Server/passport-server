import { cache } from '@repo/cache.repo'
import { currentTimestamp, structuredReturn } from '@util/common.util'
import { appConfig } from '@util/getConfig.util'
import { logger } from '@util/logger.util'
import { createHmac, timingSafeEqual } from 'crypto'

class SignatureService {
    private appSecret: string
    constructor() {
        this.appSecret = appConfig('SECRET', 'string') as string
    }

    private generateSignature(data: string) {
        try {
            const hmac = createHmac('sha256', this.appSecret).update(data).digest('hex')
            return structuredReturn(true, 200, 'Signature generated', hmac)
        } catch {
            return structuredReturn(false, 500, 'Error generating signature')
        }
    }

    private verifySignature(data: string, signature: string) {
        const hmac = this.generateSignature(data)
        if (!hmac.status || !hmac.data) return structuredReturn(false, 500, 'Error verifying signature')

        // 使用 timingSafeEqual 防止时序攻击
        const source = Buffer.from(hmac.data)
        const target = Buffer.from(signature)

        // 长度不等，先判断
        if (source.length !== target.length) return structuredReturn(false, 400, 'Signature mismatch')

        const isMatch = timingSafeEqual(source, target)

        return structuredReturn(isMatch, isMatch ? 200 : 400, isMatch ? 'Signature verified' : 'Signature mismatch')
    }

    private async checkAndFlag(criticalKey: string, hash: string, expireAt: number) {
        const currentSeconds = currentTimestamp()
        try {
            if (currentSeconds > expireAt) return structuredReturn(false, 400, 'The signature has expired')

            const cacheKey = `sign_used:${criticalKey}:${hash}`

            const insertResult = await cache.insertCache(cacheKey, true, expireAt - currentSeconds, true)

            if (!insertResult) return structuredReturn(false, 400, 'This signature has already been used')

            return structuredReturn(true, 200, 'Signature is valid and flagged as used')
        } catch (err) {
            logger.error('service/signature', 'Error checking and flagging hash usage', err)
            return structuredReturn(false, 500, 'Error checking and flagging hash usage')
        }
    }

    // Start: Introspect Token Signature
    public signIntrospectRequest(client_name: string, expires: number, introspectToken: string) {
        const dataToHash = `${client_name}:${expires}:${introspectToken}`
        return this.generateSignature(dataToHash)
    }

    public async verifyIntrospectRequest(
        client_name: string,
        expires: number,
        introspectToken: string,
        clientHash: string
    ) {
        const dataToHash = `${client_name}:${expires}:${introspectToken}`

        const verifyResult = this.verifySignature(dataToHash, clientHash)
        if (!verifyResult.status) return verifyResult

        const isUsed = await this.checkAndFlag(introspectToken, clientHash, expires)
        if (!isUsed.status) return isUsed

        return verifyResult
    }
    // End: Introspect Token Signature

    // Start: Token Signature
    public signTokenRequest(clientName: string, expires: number) {
        const dataToHash = `${clientName}:${expires}`
        return this.generateSignature(dataToHash)
    }

    public async verifyTokenRequest(clientName: string, expires: number, clientHash: string) {
        const dataToHash = `${clientName}:${expires}`

        const verifyResult = this.verifySignature(dataToHash, clientHash)
        if (!verifyResult.status) return verifyResult

        // 可能出现同一时间戳多次请求的情况，只需要确认 签名+时间戳 组合未被使用过即可
        // const isUsed = await this.checkAndFlag(clientName, clientHash, expires)
        // if (!isUsed.status) return isUsed

        return verifyResult
    }
    // End: Token Signature
}

export const signatureService = new SignatureService()
