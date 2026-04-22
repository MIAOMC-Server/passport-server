import { cache } from '@repo/cache.repo'
import { generateHex, structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'

export const generateBindToken = async (playerUUID: string, playerName: string) => {
    logger.debug('service/token', 'Generating bind token', { playerUUID, playerName })
    try {
        const rawToken = generateHex(32)
        if (!rawToken.status || !rawToken.data) return structuredReturn(false, 500, 'Error generating bind token')

        const bindToken = `bind:${rawToken.data}`

        const insertResult = await cache.insertCache(bindToken, { playerUUID, playerName }, 300, true)
        if (!insertResult) return structuredReturn(false, 500, 'Error generating bind token')

        return structuredReturn(true, 200, 'Bind token generated successfully', rawToken.data)
    } catch (error) {
        logger.error('service/token', 'Error generating bind token', error)
        return structuredReturn(false, 500, 'Error generating bind token')
    }
}

export const verifyBindToken = async (bindToken: string, playerUUID: string, playerName: string) => {
    logger.debug('service/token', 'Verifying bind token', { bindToken, playerUUID, playerName })
    try {
        const cachedPlayer = await cache.readCache<{ playerUUID: string; playerName: string }>(`bind:${bindToken}`)
        if (!cachedPlayer) return structuredReturn(false, 400, 'Invalid or expired bind token')

        if (cachedPlayer.playerUUID !== playerUUID || cachedPlayer.playerName !== playerName)
            return structuredReturn(false, 400, 'Bind token does not match the provided player UUID or player name')

        return structuredReturn(true, 200, 'Bind token verified successfully')
    } catch (error) {
        logger.error('service/token', 'Error verifying bind token', error)
        return structuredReturn(false, 500, 'Error verifying bind token')
    }
}
