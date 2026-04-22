// TODO: 此处应该加入一个检测玩家是否被封禁的功能，目前先全部标记为正常

import { Player, Prisma } from '@generated/prisma/client'
import {
    insertPlayer,
    readPlayer,
    readPlayerByName,
    readPlayerEmail,
    readPlayerList,
    readPlayersByUserId,
    updatePlayer
} from '@repo/player.repo'
import { AuditService } from '@service/audit.service'
import { minecraftAPIClient } from '@service/mojang.service'
import { structuredReturn, waitMS } from '@util/common.util'
import { logger } from '@util/logger.util'
import { getPlayerAvatarUrl } from '@util/mcavatar.util'

export const createPlayerWithUser = async (
    playerUUID: string,
    playerName: string,
    userId: string,
    isPrimary?: boolean
) => {
    logger.debug('service/player', 'Creating player service')
    try {
        // 1. 第一轮检查：名字是否被占用
        const checkNameResult = await findPlayer('playerName', playerName)

        // 如果发现有人用这个名字
        if (checkNameResult.status && checkNameResult.data) {
            // 2. 尝试修复（看看占名字的人是不是改名了）
            const fixResult = await fixDuplicatePlayerNames([checkNameResult.data as Prisma.PlayerModel])

            // 如果修复过程本身报错（API挂了等），直接返回错误
            if (!fixResult.status)
                return structuredReturn(
                    false,
                    fixResult.code || 500,
                    fixResult.message || 'Error fixing duplicate player before creating new player'
                )

            // 3. 二次检查：修复之后，再看一眼名字是不是真的腾出来了
            const doubleCheck = await findPlayer('playerName', playerName)
            if (doubleCheck.status && doubleCheck.data) {
                // 如果还查得到数据，说明那个老玩家没改名，那这个名字是真的被占用了，没法注册
                return structuredReturn(false, 409, 'Player name is currently taken by another user')
            }
        }

        // 4. 确认名字安全，执行插入
        const insertResult = await insertPlayer(playerUUID, playerName, userId, isPrimary)
        if (!insertResult.status || !insertResult.data)
            return structuredReturn(false, insertResult.code || 500, insertResult.message || 'Internal error')

        return structuredReturn(true, 200, 'Player created successfully', insertResult.data)
    } catch (err) {
        logger.error('service/player', 'Error creating player user', err)
        return structuredReturn(false, 500, 'Error creating player with user')
    }
}

export const editPlayerRole = async (playerUUID: string, newRole: Player['role']) => {
    logger.debug('service/player', 'Changing player role', { playerUUID, newRole })
    try {
        const updatedPlayer = await updatePlayer('uuid', playerUUID, { role: newRole })

        if (!updatedPlayer) return structuredReturn(false, 500, 'Failed to update player role')

        return structuredReturn(true, 200, 'Player role updated successfully', updatedPlayer)
    } catch (err) {
        logger.error('service/player', 'Error changing player role', err)
        return structuredReturn(false, 500, 'Error changing player role')
    }
}

export const findPlayerList = async (offset: number = 0, limit: number = 10) => {
    logger.debug('service/player', 'Finding player list', { offset, limit })
    try {
        if (limit > 100) return structuredReturn(false, 400, 'Limit cannot exceed 100')
        const playerListResult = await readPlayerList(offset, limit)
        if (!playerListResult.status)
            return structuredReturn(false, playerListResult.code || 500, playerListResult.message || 'Internal error')

        const playerListWithAvatar = (playerListResult.data as Prisma.PlayerModel[]).map((player) => ({
            ...player,
            status: 'normal',
            avatar: player.uuid ? getPlayerAvatarUrl(player.uuid) : null
        }))

        return structuredReturn(true, 200, 'Player list retrieved successfully', playerListWithAvatar)
    } catch (err) {
        logger.error('service/player', 'Error finding player list', err)
        return structuredReturn(false, 500, 'Error finding player list')
    }
}

export const findPlayerByUser = async (userId: string) => {
    logger.debug('service/player', 'Finding player by user ID', { userId })
    try {
        const findResult = await readPlayersByUserId(userId)

        const playerWithAvatar = (findResult.data as Prisma.PlayerModel[]).map((player) => ({
            ...player,
            status: 'normal',
            avatar: player.uuid ? getPlayerAvatarUrl(player.uuid) : null
        }))

        if (!findResult.status && !findResult.data)
            return structuredReturn(false, 404, 'Player not found for the given user ID')

        return structuredReturn(true, 200, 'Player retrieved successfully', playerWithAvatar)
    } catch (err) {
        logger.error('service/player', 'Error finding player by user ID', err)
        return structuredReturn(false, 500, 'Error finding player by user ID')
    }
}

export const findPlayer = async (identifier: 'uuid' | 'playerName', value: string) => {
    logger.debug('service/player', 'Finding player', { identifier, value })
    try {
        const { status, code, message, data } = await readPlayer(identifier, value)
        if (!status && !data) return structuredReturn(false, code || 500, message || 'Internal error')
        const playerWithAvatar = data
            ? {
                  ...data,
                  avatar: data.uuid ? getPlayerAvatarUrl(data.uuid) : null,
                  status: 'normal'
              }
            : null
        return structuredReturn(true, 200, 'Player retrieved successfully', playerWithAvatar)
    } catch (err) {
        logger.error('service/player', 'Error finding player', err)
        return structuredReturn(false, 500, 'Error finding player')
    }
}

export const checkAndFixPlayerNameDuplicate = async (name: string) => {
    logger.debug('service/player', 'Checking player duplicate', { name })
    try {
        const { status, code, message, data } = await readPlayerByName(name)
        if (!status) return structuredReturn(true, code, message || 'No duplicate player found')

        if (data?.length) {
            logger.debug('service/player', 'Duplicate player found', { name })
            const fixResult = await fixDuplicatePlayerNames(data)
            if (!fixResult.status)
                return structuredReturn(
                    false,
                    fixResult.code || 500,
                    fixResult.message || 'Error fixing duplicate player'
                )
            return structuredReturn(true, 200, 'Duplicate player name found but fixed successfully')
        }
        return structuredReturn(true, 200, 'No duplicate player found')
    } catch (err) {
        logger.error('service/player', 'Error checking player duplicate', err)
        return structuredReturn(false, 500, 'Error checking player duplicate')
    }
}

export const fixDuplicatePlayerNames = async (players: Prisma.PlayerModel[]) => {
    logger.debug('service/player', 'Fixing duplicate player names', { count: players.length })
    try {
        AuditService.recordAudit({
            action: 'fix_duplicate_player_names_initiated',
            details: {
                count: players.length,
                players
            }
        })

        for (const player of players) {
            // 防御性判断：防止传进来的数据有问题
            if (!player || !player.uuid) continue

            await waitMS(500) // 避免请求过于频繁
            const formattedUUID = player.uuid.replace(/-/g, '')
            const { status, code, data } = await minecraftAPIClient.getProfile('uuid', formattedUUID)

            // 如果连 Mojang API 都查不到或者报错，记录审计并报错
            if (!status || code !== 200 || !data || !data.id) {
                AuditService.recordAudit({
                    action: 'fix_duplicate_player_names_failed',
                    details: {
                        playerUUID: player.uuid,
                        reason: 'Failed to fetch profile from Minecraft API',
                        apiCode: code
                    }
                })
                // 这里其实可以选择 continue 让循环继续，但为了严谨报错也行
                return structuredReturn(false, 500, 'Player name deduplicated and fixed failed (API Error)')
            }

            // 如果名字没变，继续看下一个（或者结束）
            if (data.name === player.playerName) {
                continue
            }

            // 如果名字变了，更新数据库
            const updateResult = await updatePlayer('uuid', player.uuid, {
                playerName: data.name
            })

            if (!updateResult.status) {
                AuditService.recordAudit({
                    action: 'fix_duplicate_player_names_failed',
                    details: {
                        playerUUID: player.uuid,
                        reason: 'Failed to update player name',
                        apiCode: code
                    }
                })
                return structuredReturn(false, 500, 'Player name deduplicated and fixed failed (DB Error)')
            }

            AuditService.recordAudit({
                action: 'fix_duplicate_player_name_success',
                details: {
                    playerUUID: player.uuid,
                    oldName: player.playerName,
                    newName: data.name
                }
            })
        }
        return structuredReturn(true, 200, 'Duplicate player names fixed process completed')
    } catch (err) {
        logger.error('service/player', 'Error fixing duplicate player names', err)
        return structuredReturn(false, 500, 'Error fixing duplicate player names')
    }
}

export const isPlayerBelongToUser = async (playerUUID: string, userId: string) => {
    logger.debug('repo/player', 'Checking if player belongs to user', { playerUUID, userId })

    const readResult = await readPlayer('uuid', playerUUID)
    if (readResult.code === 404) return structuredReturn(false, 404, 'Player not found')
    if (!readResult.status) return structuredReturn(false, 500, 'Error checking player ownership')
    if (!readResult.data) return structuredReturn(false, 500, 'Error checking player ownership')

    if (readResult.data?.userId !== userId) return structuredReturn(false, 403, 'Player does not belong to user')

    return structuredReturn(true, 200, 'Player belongs to user')
}

export const findPlayerEmail = async (playerUUID: string) => {
    logger.debug('service/player', 'Finding player email by player UUID', { playerUUID })
    try {
        const { status, code, message, data } = await readPlayerEmail(playerUUID)
        if (!status || !data) return structuredReturn(false, code || 500, message || 'Error retrieving user email')

        return structuredReturn(true, 200, 'User player email retrieved successfully', data)
    } catch (err) {
        logger.error('service/player', 'Error finding player email by player UUID', err)
        return structuredReturn(false, 500, 'Error finding player email by player UUID')
    }
}

export const findUserPrimaryPlayer = async (userId: string) => {
    logger.debug('service/player', 'Finding user primary player by user ID', { userId })
    try {
        const findResult = await readPlayersByUserId(userId)

        if (!findResult.status && !findResult.data)
            return structuredReturn(false, 404, 'Player not found for the given user ID')

        const primaryPlayer = (findResult.data as Prisma.PlayerModel[]).find((player) => player.isPrimary)
        if (!primaryPlayer) return structuredReturn(false, 404, 'Primary player not found for the given user ID')

        return structuredReturn(true, 200, 'Primary player retrieved successfully', primaryPlayer)
    } catch (err) {
        logger.error('service/player', 'Error finding user primary player by user ID', err)
        return structuredReturn(false, 500, 'Error finding user primary player by user ID')
    }
}
