import { runInTransaction } from '@repo/index.repo'
import { updatePlayer } from '@repo/player.repo'
import { AuditService } from '@service/audit.service'
import { verifyPasswd } from '@service/auth.service'
import { createPlayerWithUser, findPlayerByUser, isPlayerBelongToUser } from '@service/player.service'
import { SessionData } from '@service/session.service'
import { findUser } from '@service/user.service'
import { isEmail, structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'

interface UserLoginArguments {
    identifier: string
    password: string
}

interface PlayerInfo {
    playerUUID: string
    playerName: string
}

export const processPlayerCreateWithExisting = async (
    { identifier, password }: UserLoginArguments,
    { playerUUID, playerName }: PlayerInfo
) => {
    logger.debug('processor/player', 'Processing player create with existing user', { identifier, playerUUID })

    try {
        let identifierType: 'email' | 'username' = 'username'
        if (isEmail(identifier).status) {
            identifierType = 'email'
        }

        const verifyPasswdResult = await verifyPasswd(identifierType, identifier, password)
        if (!verifyPasswdResult.status || !verifyPasswdResult.data?.compare)
            return structuredReturn(false, 400, 'Invalid credentials')

        const findUserId = await findUser(identifierType, identifier)
        if (!findUserId.status || !findUserId.data) return structuredReturn(false, 500, 'Error finding user')

        const userId = findUserId.data.id

        const createPlayerResult = await createPlayerWithUser(playerUUID, playerName, userId)
        if (!createPlayerResult.status) {
            await AuditService.recordAudit({
                action: 'player_bind_existing_failed',
                details: { playerUUID, playerName, reason: createPlayerResult.message || 'create_player_failed' },
                userId,
                playerId: playerUUID
            })
            return structuredReturn(false, createPlayerResult.code, createPlayerResult.message)
        }

        await AuditService.recordAudit({
            action: 'player_bind_existing_success',
            details: { playerUUID, playerName },
            userId,
            playerId: playerUUID
        })

        return structuredReturn(true, 200, 'Player created and bound successfully', createPlayerResult.data)
    } catch (error) {
        logger.error('processor/player', 'Error processing player create with existing user', error)
        await AuditService.recordAudit({
            action: 'player_bind_existing_failed',
            details: { playerUUID, playerName, reason: (error as Error).message || 'unknown_error' },
            playerId: playerUUID
        })
        return structuredReturn(false, 500, 'Error processing player create with existing user')
    }
}

export const processPlayerCreateWithSession = async (
    sessionData: SessionData,
    { playerUUID, playerName }: PlayerInfo
) => {
    logger.debug('processor/player', 'Processing player create with session', { playerUUID })

    try {
        if (!sessionData) return structuredReturn(false, 401, 'Invalid or expired session token')

        const userId = sessionData.user_id
        const userName = sessionData.username

        const createPlayerResult = await createPlayerWithUser(playerUUID, playerName, userId)
        if (!createPlayerResult.status) {
            await AuditService.recordAudit({
                action: 'player_bind_existing_failed',
                details: { playerUUID, playerName, reason: createPlayerResult.message || 'create_player_failed' },
                userId,
                playerId: playerUUID
            })
            return structuredReturn(false, createPlayerResult.code, createPlayerResult.message)
        }

        await AuditService.recordAudit({
            action: 'player_bind_existing_success',
            details: { playerUUID, playerName },
            userId,
            playerId: playerUUID
        })

        return structuredReturn(true, 200, 'Player created and bound successfully', {
            username: userName,
            ...createPlayerResult.data
        })
    } catch (error) {
        logger.error('processor/player', 'Error processing player create with session', error)
        return structuredReturn(false, 500, 'Error processing player create with session')
    }
}

export const processPlayerChangePrimary = async (session: SessionData, pendingPrimaryUUID: string) => {
    logger.debug('processor/player', 'Processing player change primary', { pendingPrimaryUUID })

    try {
        if (!session) {
            await AuditService.recordAudit({
                action: 'player_primary_change_failed',
                details: { pendingPrimaryUUID, reason: 'invalid_or_expired_session' }
            })
            return structuredReturn(false, 401, 'Invalid or expired session token')
        }

        const { user_id, is_primary } = session
        if (!is_primary) {
            await AuditService.recordAudit({
                action: 'player_primary_change_failed',
                details: { pendingPrimaryUUID, reason: 'non_primary_session' },
                userId: user_id,
                playerId: pendingPrimaryUUID
            })
            return structuredReturn(false, 403, 'Only users with a primary session can perform this action')
        }

        const checkPlayerBelongsResult = await isPlayerBelongToUser(pendingPrimaryUUID, user_id)
        if (!checkPlayerBelongsResult.status)
            return structuredReturn(false, checkPlayerBelongsResult.code, checkPlayerBelongsResult.message)

        return runInTransaction(async () => {
            try {
                const findPlayerList = await findPlayerByUser(user_id)

                if (!findPlayerList.status) return structuredReturn(false, findPlayerList.code, findPlayerList.message)
                if (!findPlayerList.data || findPlayerList.data.length === 0)
                    return structuredReturn(false, 404, 'No players found for user')

                const primaryPlayer = findPlayerList.data?.filter((p) => p.isPrimary)
                if (primaryPlayer.length === 0 || primaryPlayer.length > 1)
                    // 理论上不应该发生，除非数据库数据异常
                    return structuredReturn(false, 500, 'Primary player data is inconsistent')

                if (!primaryPlayer) return structuredReturn(false, 404, 'Primary player not found')

                const playerInfo = primaryPlayer[0]
                const setToSecondaryResult = await updatePlayer('uuid', playerInfo.uuid, { isPrimary: false })
                if (!setToSecondaryResult.status) {
                    throw new Error(
                        `Failed to set current primary player to secondary: ${setToSecondaryResult.message}`
                    )
                }

                const setNewPrimaryResult = await updatePlayer('uuid', pendingPrimaryUUID, { isPrimary: true })
                if (!setNewPrimaryResult.status) {
                    throw new Error(
                        `Failed to set new primary player: ${setNewPrimaryResult.message}. Attempting to roll back previous change.`
                    )
                }

                const slimmedData = {
                    previousPrimary: playerInfo.uuid,
                    newPrimary: pendingPrimaryUUID
                }

                await AuditService.recordAudit({
                    action: 'player_primary_change_success',
                    details: slimmedData,
                    userId: user_id,
                    playerId: pendingPrimaryUUID
                })

                return structuredReturn(true, 200, 'Primary player changed successfully', slimmedData)
            } catch (error) {
                logger.error('processor/player', 'Error in transaction for player change primary', error)
                throw new Error('Transaction failed')
            }
        })
    } catch (error) {
        logger.error('processor/player', 'Error processing player change primary', error)
        await AuditService.recordAudit({
            action: 'player_primary_change_failed',
            details: { pendingPrimaryUUID, reason: (error as Error).message || 'unknown_error' },
            userId: session?.user_id,
            playerId: pendingPrimaryUUID
        })
        return structuredReturn(false, 500, 'Error processing player change primary')
    }
}
