import { buildCacheKey } from '@passport-types/cache.type'
import { cache } from '@repo/cache.repo'
import { currentTimestamp, generateHex, structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'

export interface BindTokenData {
    playerUUID: string
    playerName: string
    expiredAt: number
}

export const generateBindToken = async (playerUUID: string, playerName: string) => {
    logger.debug('service/token', 'Generating bind token', { playerUUID, playerName })
    try {
        const rawToken = generateHex(64)
        if (!rawToken.status || !rawToken.data) return structuredReturn(false, 500, 'Error generating bind token')

        const currentTime = currentTimestamp()
        const bindToken = buildCacheKey('bind.token', { token: rawToken.data })

        const insertResult = await cache.insertCache(
            bindToken,
            { playerUUID, playerName, expiredAt: currentTime + 300 } as BindTokenData,
            300,
            true
        )
        if (!insertResult) return structuredReturn(false, 500, 'Error generating bind token')

        return structuredReturn(true, 200, 'Bind token generated successfully', rawToken.data)
    } catch (error) {
        logger.error('service/token', 'Error generating bind token', error)
        return structuredReturn(false, 500, 'Error generating bind token')
    }
}

export const readBindTokenData = async (bindToken: string) => {
    logger.debug('service/token', 'Reading bind token data', { bindToken })
    try {
        const currentTime = currentTimestamp()

        const tokenData = await cache.readCache<BindTokenData>(buildCacheKey('bind.token', { token: bindToken }))

        if (!tokenData || tokenData.expiredAt < currentTime)
            return structuredReturn(false, 404, 'Bind token not found or expired')

        return structuredReturn(true, 200, 'Bind token data retrieved successfully', tokenData)
    } catch (error) {
        logger.error('service/token', 'Error reading bind token data', error)
        return structuredReturn(false, 500, 'Error reading bind token data')
    }
}

export const verifyBindToken = async (bindToken: string, playerUUID: string, playerName: string) => {
    logger.debug('service/token', 'Verifying bind token', { bindToken, playerUUID, playerName })
    try {
        const cachedPlayer = await cache.readCache<{ playerUUID: string; playerName: string }>(
            buildCacheKey('bind.token', { token: bindToken })
        )
        if (!cachedPlayer) return structuredReturn(false, 400, 'Invalid or expired bind token')

        if (cachedPlayer.playerUUID !== playerUUID || cachedPlayer.playerName !== playerName)
            return structuredReturn(false, 400, 'Bind token does not match the provided player UUID or player name')

        return structuredReturn(true, 200, 'Bind token verified successfully')
    } catch (error) {
        logger.error('service/token', 'Error verifying bind token', error)
        return structuredReturn(false, 500, 'Error verifying bind token')
    }
}

export const revokeBindToken = async (bindToken: string) => {
    logger.debug('service/token', 'Revoking bind token', { bindToken })
    const cacheKey = buildCacheKey('bind.token', { token: bindToken })

    try {
        await cache.removeCache(cacheKey)
        return structuredReturn(true, 200, 'Bind token revoked successfully')
    } catch (error) {
        logger.error('service/token', 'Error revoking bind token', error)
        return structuredReturn(false, 500, 'Error revoking bind token')
    }
}
