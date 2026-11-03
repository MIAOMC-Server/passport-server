import { Player, PlayerRole } from '@generated/prisma/client'
import { buildCacheKey, CacheRedisKey } from '@passport-types/cache.type'
import { cache } from '@repo/cache.repo'
import { runInTransaction } from '@repo/index.repo'
import { insertPlayer, readPlayer, readPlayerByProfile, readPlayerWithProfile, updatePlayer } from '@repo/player.repo'
import { readProfileByUser as readProfileByUser } from '@repo/profile.repo'
import { AuditService } from '@service/audit.service'
import { infoClient } from '@service/infoclient.service'
import { minecraftAPIClient } from '@service/minecraft.service'
import { structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { lockOperation, unlockOperation } from '@util/lock.util'
import { logger } from '@util/logger.util'
import { randomUUID } from 'crypto'

export const createPlayer = async (playerUUID: string, playerName: string) => {
    logger.debug('service/player', 'Creating player', { playerUUID, playerName })

    const lockKey = buildCacheKey('player.create.lock', { playerUUID })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        60,
        'Player creation is already in progress. Please wait.'
    )
    if (!lockResult.status) return lockResult

    try {
        const getPlayerGroup = await infoClient.getPlayerGroup(playerUUID)
        if (!getPlayerGroup.status) {
            logger.warn('service/player', 'Failed to get player group from Info service', { playerUUID })
            return structuredReturn(false, 500, 'Failed to get player group from Info service')
        }

        const playerRole = getPlayerGroup.data || undefined

        const insertPlayerResult = await insertPlayer(playerUUID, playerName, playerRole)
        if (!insertPlayerResult.status) {
            AuditService.recordAudit({
                action: 'system.player.create.failed',
                details: {
                    playerId: playerUUID,
                    errorReason: insertPlayerResult.message || 'Failed to insert player into database'
                }
            })
            logger.warn('service/player', 'Failed to insert player into database', { playerUUID, playerName })
            return structuredReturn(false, 500, 'Failed to insert player into database')
        }

        const player = insertPlayerResult.data?.player
        if (!player) return structuredReturn(false, 500, 'Failed to retrieve player data after insertion')

        // 审计操作 system.player.create
        AuditService.recordAudit({ action: 'system.player.create.success', details: { playerId: player.id } })

        return structuredReturn(true, 200, 'Player created successfully', { player })
    } catch (err) {
        return serviceErrorHandler(err, 'service/player', 'Error creating player')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const findPlayer = async (identifier: 'id' | 'uuid', value: string) => {
    logger.debug('service/player', 'Finding player', { identifier, value })

    try {
        const readPlayerResult = await readPlayer(identifier, value)
        if (!readPlayerResult.status) {
            logger.warn('service/player', 'Failed to find player in database', { identifier, value })
            return structuredReturn(false, 404, 'Player not found')
        }

        const player = readPlayerResult.data?.player
        if (!player) return structuredReturn(false, 404, 'Player not found')

        return structuredReturn(true, 200, 'Player found', { player })
    } catch (err) {
        return serviceErrorHandler(err, 'service/player', 'Error finding player')
    }
}

export const syncPlayerNameWithMinecraft = async (
    userId: string,
    options?: { forceSync?: boolean; autoSync?: boolean }
) => {
    const { forceSync = false, autoSync = false } = options ?? {}
    logger.debug('service/player', 'Syncing player name with Minecraft', { userId, forceSync, autoSync })

    const syncedKey = buildCacheKey('user.playerName.syncCooldown.lock', { userId })
    const autoSyncedKey = buildCacheKey('user.playerName.autoSyncCooldown.lock', { userId })
    const syncingKey = buildCacheKey('user.playerName.sync.lock', { userId })

    const syncingLockToken = randomUUID()
    let rateLimitKeyToCleanup: CacheRedisKey<'lock'> | undefined
    let rateLimitTokenToCleanup: string | undefined
    let syncSucceeded = false
    let lockAcquired = false
    try {
        // 防止重复请求导致的并发问题，NX 保证只有一个请求能拿到锁
        // lockOperation 成功（status=true）= 拿到锁，继续执行；失败 = 被占用，返回
        const lockResult = await lockOperation(
            syncingKey,
            syncingLockToken,
            60 * 60,
            'Player name sync is already in progress. Please wait.'
        )
        if (!lockResult.status) return lockResult
        lockAcquired = true

        // 自动同步：7天内只执行一次
        if (autoSync) {
            const autoSyncLockToken = randomUUID()
            const isAutoSynced = await lockOperation(
                autoSyncedKey,
                autoSyncLockToken,
                7 * 24 * 60 * 60,
                'Auto sync skipped, already synced recently.'
            )
            if (!isAutoSynced.status) return structuredReturn(true, 200, 'Auto sync skipped, already synced recently.')
            rateLimitKeyToCleanup = autoSyncedKey
            rateLimitTokenToCleanup = autoSyncLockToken
        }

        // 手动同步：24小时内只能同步一次，除非强制同步
        if (!autoSync) {
            const syncedLockToken = randomUUID()
            const isSynced = await lockOperation(syncedKey, syncedLockToken, 24 * 60 * 60)
            // lockOperation 成功 = key 不存在（24h 已过）= 可以继续同步
            // lockOperation 失败 = key 已存在（24h 内已同步）= 被限流
            if (!isSynced.status && !forceSync) {
                AuditService.recordAudit({
                    action: 'user.profile.player.syncManually.failed',
                    details: { userId, errorReason: 'Too many sync attempts' },
                    userId
                })
                return structuredReturn(false, 429, 'You can only sync once every 24 hours. Please try again tomorrow.')
            }
            if (isSynced.status) {
                rateLimitKeyToCleanup = syncedKey
                rateLimitTokenToCleanup = syncedLockToken
            }
        }

        const readPlayerResult = await findPlayersByUser(userId)
        if (!readPlayerResult.status) {
            logger.warn('service/player', 'Failed to find players for user', { userId })
            return readPlayerResult
        }

        const players = readPlayerResult.data
        if (!players || players.length === 0) {
            return structuredReturn(false, 404, 'No players found for user')
        }

        const checkDiffResult = await checkPlayerDiff(players)
        if (!checkDiffResult.status || !checkDiffResult.data?.pendingToUpdate) return checkDiffResult

        const fixResult = await fixPlayerNameDuplicate(checkDiffResult.data.pendingToUpdate)
        if (!fixResult.status) return fixResult

        syncSucceeded = true
        // 限流 key 由 lockOperation 原子设置，成功后保留自然过期即可，无需额外 insertCache

        // 审计操作 user.profile.player.syncManually
        AuditService.recordAudit({
            action: 'user.profile.player.syncManually.success',
            details: { userId },
            userId
        })

        return structuredReturn(true, 200, 'Player names synced with Minecraft successfully')
    } catch (err) {
        AuditService.recordAudit({
            action: 'user.profile.player.syncManually.failed',
            details: {
                userId,
                errorReason: err instanceof Error ? err.message : 'Unknown error'
            },
            userId
        })
        return serviceErrorHandler(err, 'service/player', 'Error syncing player name with Minecraft')
    } finally {
        if (lockAcquired) await unlockOperation(syncingKey, syncingLockToken)

        // 同步失败时释放限流 key，允许用户重试
        if (!syncSucceeded && rateLimitKeyToCleanup && rateLimitTokenToCleanup) {
            await unlockOperation(rateLimitKeyToCleanup, rateLimitTokenToCleanup)
        }
    }
}

export const findPlayersByUser = async (userId: string) => {
    logger.debug('service/player', 'Finding players by user ID', { userId })

    let players: Player[] = []
    try {
        const readProfileResult = await readProfileByUser(userId)
        if (!readProfileResult.status) {
            logger.warn('service/player', 'Failed to read profiles for user', { userId })
            return structuredReturn(
                false,
                readProfileResult.code || 500,
                readProfileResult.message || 'Failed to read profiles for user'
            )
        }

        if (readProfileResult.data?.length === 0 || !readProfileResult.data)
            return structuredReturn(false, 404, 'No player found for user')

        for (const profile of readProfileResult.data) {
            const readPlayerResult = await readPlayerByProfile(profile.id)
            if (!readPlayerResult.status)
                return structuredReturn(
                    false,
                    readPlayerResult.code || 500,
                    readPlayerResult.message || 'Failed to read player by profile'
                )

            if (readPlayerResult.data) players.push(readPlayerResult.data)
        }

        return structuredReturn(true, 200, 'Players found for user', players)
    } catch (err) {
        return serviceErrorHandler(err, 'service/player', 'Error finding players by user ID')
    }
}

type CheckPlayerDiffParams = string | Player[]
export const checkPlayerDiff = async (Params: CheckPlayerDiffParams) => {
    logger.debug('service/player', 'Checking for name differences', { Params })

    let isArray: boolean = false
    if (Array.isArray(Params)) isArray = true

    let pendingToUpdate: { uuid: string; name: string; nameFromMinecraft: string }[] = []

    try {
        if (isArray) {
            const players = Params as Player[]
            for (const player of players) {
                const playerName = player.playerName
                const playerUUID = player.uuid
                const nameFromMinecraft = await minecraftAPIClient.getProfileRetry('uuid', playerUUID, {
                    maxRetries: 6,
                    retryDelay: 2000
                })

                if (nameFromMinecraft.status && nameFromMinecraft.data) {
                    if (nameFromMinecraft.data.name !== playerName)
                        pendingToUpdate.push({
                            uuid: playerUUID,
                            name: playerName,
                            nameFromMinecraft: nameFromMinecraft.data.name
                        })
                } else {
                    logger.warn('service/player', 'Failed to fetch player name from Minecraft API', { playerUUID })
                }
            }
        } else {
            const playerUUID = Params as string
            const readResult = await readPlayer('uuid', playerUUID)
            if (!readResult.status || !readResult.data?.player.playerName)
                return structuredReturn(
                    false,
                    readResult.code || 500,
                    readResult.message || 'Failed to read player data'
                )

            const playerName = readResult.data?.player?.playerName

            const nameFromMinecraft = await minecraftAPIClient.getProfileRetry('uuid', playerUUID, {
                maxRetries: 6,
                retryDelay: 2000
            })

            if (nameFromMinecraft.status && nameFromMinecraft.data) {
                if (nameFromMinecraft.data.name !== playerName)
                    pendingToUpdate.push({
                        uuid: playerUUID,
                        name: playerName || '',
                        nameFromMinecraft: nameFromMinecraft.data.name
                    })
            } else {
                logger.warn('service/player', 'Failed to fetch player name from Minecraft API', { playerUUID })
            }
        }

        return structuredReturn(true, 200, 'Player differences checked', { pendingToUpdate })
    } catch (err) {
        return serviceErrorHandler(err, 'service/player', 'Error checking player differences')
    }
}

export const fixPlayerNameDuplicate = async (
    pendingToUpdate: { uuid: string; name: string; nameFromMinecraft: string }[]
) => {
    logger.debug('service/player', 'Fixing player name duplicates', { pendingToUpdate })
    let currentPlayerUUID: string = pendingToUpdate[0]?.uuid || 'unknown'

    try {
        await runInTransaction(async () => {
            for (const player of pendingToUpdate) {
                currentPlayerUUID = player.uuid
                const updateResult = await updatePlayer('uuid', player.uuid, { playerName: player.nameFromMinecraft })
                if (!updateResult.status) {
                    logger.warn('service/player', 'Failed to update player name in database', {
                        playerUUID: player.uuid
                    })
                    throw new Error(`Failed to update player name for UUID ${player.uuid}`)
                }

                // 审计操作 system.player.update
                AuditService.recordAudit({
                    action: 'system.player.update.success',
                    details: {
                        playerId: player.uuid,
                        changes: { playerName: { former: player.name, current: player.nameFromMinecraft } }
                    }
                })
            }
        })
        return structuredReturn(true, 200, 'Player name duplicates fixed successfully')
    } catch (err) {
        AuditService.recordAudit({
            action: 'system.player.update.failed',
            details: {
                playerId: currentPlayerUUID,
                errorReason: err instanceof Error ? err.message : 'Unknown error'
            }
        })
        return serviceErrorHandler(err, 'service/player', 'Error fixing player name duplicates')
    }
}

export const isPlayerAbleToBind = async (playerUUID: string) => {
    logger.debug('service/player', 'Checking if player is able to bind', { playerUUID })

    try {
        const readResult = await readPlayerWithProfile('uuid', playerUUID)
        if (!readResult.status) return structuredReturn(false, 500, 'Error reading player data')

        const readData = readResult.data
        let response = {
            isExist: false,
            ableToBind: false
        }

        if (readData) response.isExist = true
        if (readData && !readData.profile) response.ableToBind = true

        return structuredReturn(true, 200, 'Player bindability checked successfully', response)
    } catch (err) {
        return serviceErrorHandler(err, 'service/player', 'Error checking if player is able to bind')
    }
}

export const syncPlayerGroupFromServer = async (playerUUID: string) => {
    logger.debug('service/player', 'Syncing player data from MIAOMC', { playerUUID })

    let useLock = false

    const lockKey = buildCacheKey('player.syncGroup.lock', { playerUUID })
    const cacheKey = buildCacheKey('player.group', { playerUUID })
    let lockTokenSync = ''
    try {
        // findCache
        const cachedGroup = await cache.readCache(cacheKey)
        if (cachedGroup) {
            return structuredReturn(
                true,
                200,
                'Player group fetched from cache successfully',
                cachedGroup as PlayerRole
            )
        }
        lockTokenSync = randomUUID()
        const lockResult = await lockOperation(
            lockKey,
            lockTokenSync,
            30,
            'Player data sync is already in progress. Please wait.'
        )
        if (!lockResult.status) return lockResult
        useLock = true

        const findPlayerResult = await readPlayer('uuid', playerUUID)
        if (!findPlayerResult.status || !findPlayerResult.data)
            return structuredReturn(false, 500, 'Failed to read player data from database')

        const remoteResult = await infoClient.getPlayerGroup(playerUUID)
        if (!remoteResult.status || !remoteResult.data)
            return structuredReturn(false, 500, 'Failed to fetch player data from MIAOMC')

        const remoteGroup = remoteResult.data

        if (remoteGroup !== findPlayerResult.data.player.role) {
            const updateResult = await updatePlayer('uuid', playerUUID, { role: remoteGroup })
            if (!updateResult.status) return structuredReturn(false, 500, 'Failed to update player group in database')
        }

        void cache.insertCache(cacheKey, remoteGroup, 15 * 60)

        return structuredReturn(true, 200, 'Player data synced from MIAOMC successfully', remoteGroup as PlayerRole)
    } catch (err) {
        return serviceErrorHandler(err, 'service/player', 'Error syncing player data from MIAOMC')
    } finally {
        if (useLock) await unlockOperation(lockKey, lockTokenSync)
    }
}
