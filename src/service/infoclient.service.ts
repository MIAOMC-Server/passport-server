import { PlayerRole } from '@generated/prisma/client'
import { currentTimestamp, structuredReturn } from '@util/common.util'
import { appConfigs } from '@util/getConfig.util'
import { logger } from '@util/logger.util'
import axios from 'axios'
import crypto from 'crypto'

export const playerRoleMap = {
    owner: PlayerRole.owner,
    staff: PlayerRole.staff,
    moderator: PlayerRole.moderator,
    member: PlayerRole.member
}

interface RemoteResponse<T = unknown> {
    status: boolean
    code: number
    message: string
    data?: T
}

interface TokenData {
    token: string
}

const { INFO_ENDPOINT, INFO_API_KEY, INFO_API_SECRET, INFO_API_SALT } = appConfigs({
    INFO_ENDPOINT: 'string',
    INFO_API_KEY: 'string',
    INFO_API_SECRET: 'string',
    INFO_API_SALT: 'string'
}) as Record<string, string>

class InfoClientService {
    private endpoint: string
    private apiKey: string
    private apiSecret: string
    private salt: string

    constructor() {
        this.endpoint = INFO_ENDPOINT
        this.apiKey = INFO_API_KEY
        this.apiSecret = INFO_API_SECRET
        this.salt = INFO_API_SALT
    }

    private async generateAuthHeaders(method: string, path: string, payload: string) {
        const timestamp = currentTimestamp('milliseconds', 'number')
        const expireAt = timestamp + 300
        const nonce = crypto.randomBytes(16).toString('hex')
        const payloadToBase64 = Buffer.from(payload || 'null').toString('base64')

        const hash = await crypto
            .createHmac('sha256', this.apiSecret)
            .update(`${method}:${path}//${payloadToBase64}@${timestamp}\n${nonce}\n${expireAt}\n${this.salt}`)
            .digest('hex')

        return {
            'x-miaomc-info-key': this.apiKey,
            'x-miaomc-info-token': hash,
            'x-miaomc-info-timestamp': timestamp.toString(),
            'x-miaomc-info-expire': expireAt.toString(),
            'x-miaomc-info-nonce': nonce
        }
    }

    private async sendRequest<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payloads: unknown) {
        logger.debug('util/infoClient', 'Sending request to Info service', { path, payloads })
        try {
            const authHeaders = await this.generateAuthHeaders(method, path, JSON.stringify(payloads))

            const result = await axios({
                method,
                url: this.endpoint + path,
                headers: authHeaders,
                data: payloads
            })

            logger.debug('util/infoClient', 'Received response from Info service', {
                path,
                status: result.status,
                data: result.data
            })
            const resultData = result.data as RemoteResponse<T>

            const ok = !!resultData.status || result.status === 200
            const codeNum = typeof resultData.code === 'number' ? resultData.code : result.status
            const msg = resultData.message || 'Request to Info service successful'

            return structuredReturn(ok, codeNum, msg, resultData.data as T)
        } catch (err) {
            logger.warn('util/infoClient', 'Error sending request to Info service', err)
            return structuredReturn(false, 500, 'Error getting verifier token from Info service')
        }
    }

    async getVerifierToken(tokenUUID: string) {
        const path = `/token/${tokenUUID}`
        const result = await this.sendRequest<TokenData>('POST', path, {})

        return structuredReturn(
            result.status,
            result.code || 500,
            result.message || 'internal server error',
            result.data
        )
    }

    async getPlayerGroup(playerUUID: string) {
        const path = `/player/${playerUUID}/group`
        const result = await this.sendRequest<string>('GET', path, {})

        let playerRole: PlayerRole | null = null
        if (result.data) {
            const matchedKey = Object.keys(playerRoleMap).find(
                (key) => key.toLowerCase() === result.data!.toLowerCase()
            )
            if (matchedKey) {
                playerRole = playerRoleMap[matchedKey as keyof typeof playerRoleMap]
            } else {
                playerRole = 'MEMBER' as PlayerRole
            }
        }

        return structuredReturn(
            result.status,
            result.code ?? 500,
            result.message ?? 'internal server error',
            playerRole
        )
    }
}

export const infoClient = new InfoClientService()
