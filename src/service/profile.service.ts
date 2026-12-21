import { Profile } from '@generated/prisma/browser'
import { RecordChange } from '@passport-types/audit.type'
import { buildCacheKey } from '@passport-types/cache.type'
import { runInTransaction } from '@repo/index.repo'
import { readProfileByPlayerUUID } from '@repo/player.repo'
import {
    deleteProfile,
    insertProfile,
    isPlayerBelongsToUser,
    ProfileUpdatePatch,
    readProfile,
    readProfileList,
    ReadProfileListFilters,
    readProfileWithPlayer,
    readProfileWithUser,
    updateProfile
} from '@repo/profile.repo'
import { readUserProfileList } from '@repo/user.repo'
import { AuditService } from '@service/audit.service'
import { structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { lockOperation, unlockOperation } from '@util/lock.util'
import { logger } from '@util/logger.util'
import { randomUUID } from 'crypto'

export const createProfile = async (userId: string, playerUUID: string, isPrimary: boolean) => {
    logger.debug('service/profile', 'Creating profile', { userId, playerUUID, isPrimary })

    const lockKey = buildCacheKey('profile.create.lock', { playerUUID })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        30,
        'Profile creation is already in progress. Please wait.'
    )
    if (!lockResult.status) {
        AuditService.recordAudit({
            action: 'user.profile.create.failed',
            details: { userId, errorReason: lockResult.message || 'Profile creation is already in progress' },
            userId
        })
        return lockResult
    }

    try {
        const checkPlayerExistResult = await readProfileByPlayerUUID(playerUUID)
        if (!checkPlayerExistResult.status) {
            const errorReason = checkPlayerExistResult.message || 'Failed to check existing profile by playerUUID'
            AuditService.recordAudit({
                action: 'user.profile.create.failed',
                details: { userId, errorReason },
                userId
            })
            return structuredReturn(false, checkPlayerExistResult.code || 500, errorReason)
        }

        if (checkPlayerExistResult.data?.profile) {
            AuditService.recordAudit({
                action: 'user.profile.create.failed',
                details: { userId, errorReason: 'Profile already exists for this playerUUID' },
                userId
            })
            return structuredReturn(false, 400, 'Profile already exists for this playerUUID')
        }

        const findExistingResult = await readUserProfileList('id', userId)
        if (!findExistingResult.status) {
            const errorReason = findExistingResult.message || 'Failed to check existing profile by playerUUID'
            AuditService.recordAudit({
                action: 'user.profile.create.failed',
                details: { userId, errorReason },
                userId
            })
            return structuredReturn(false, findExistingResult.code || 500, errorReason)
        }

        if (isPrimary) {
            const hasPrimary = findExistingResult.data?.some((profile) => profile.isPrimary)
            if (hasPrimary) {
                const errorReason = 'User already has a primary profile. Cannot create another primary profile.'
                AuditService.recordAudit({
                    action: 'user.profile.create.failed',
                    details: { userId, errorReason },
                    userId
                })
                return structuredReturn(false, 400, errorReason)
            }
        }

        const insertResult = await insertProfile(userId, playerUUID, isPrimary)
        if (!insertResult.status || !insertResult.data) {
            const errorReason = insertResult.message || 'Failed to create profile'
            AuditService.recordAudit({
                action: 'user.profile.create.failed',
                details: { userId, errorReason },
                userId
            })
            return structuredReturn(false, 500, errorReason)
        }

        AuditService.recordAudit({
            action: 'user.profile.create.success',
            details: { profileId: insertResult.data.id, userId },
            userId,
            profileId: insertResult.data.id
        })

        return structuredReturn(true, 201, 'Profile created successfully', insertResult.data)
    } catch (err) {
        AuditService.recordAudit({
            action: 'user.profile.create.failed',
            details: { userId, errorReason: err instanceof Error ? err.message : 'Unknown error' },
            userId
        })
        return serviceErrorHandler(err, 'service/profile', 'Error creating profile')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

// 这个函数不太对劲，后期考虑添加 Profile -> introspectToken 的 redis set
export const removeProfile = async (profileId: string, reason: string = 'User requested profile deletion') => {
    logger.debug('service/profile', 'Removing profile', { profileId })

    try {
        const deleteResult = await deleteProfile(profileId)
        if (!deleteResult.status) {
            const errorReason = deleteResult.message || 'Failed to remove profile'
            AuditService.recordAudit({
                action: 'user.profile.delete.failed',
                details: { profileId, errorReason },
                profileId
            })
            return structuredReturn(false, 500, errorReason)
        }

        AuditService.recordAudit({
            action: 'user.profile.delete.success',
            details: { profileId, reason },
            userId: deleteResult.data?.userId,
            profileId
        })

        return structuredReturn(true, 200, 'Profile removed successfully')
    } catch (err) {
        AuditService.recordAudit({
            action: 'user.profile.delete.failed',
            details: { profileId, errorReason: err instanceof Error ? err.message : 'Unknown error' },
            profileId
        })
        return serviceErrorHandler(err, 'service/profile', 'Error removing profile')
    }
}

export const editProfile = async (profileId: string, patch: ProfileUpdatePatch) => {
    logger.debug('service/profile', 'Editing profile', { profileId, patch })

    const lockKey = buildCacheKey('profile.update.lock', { profileId })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        30,
        'Profile editing is already in progress. Please wait.'
    )
    if (!lockResult.status) {
        AuditService.recordAudit({
            action: 'user.profile.update.failed',
            details: { profileId, errorReason: lockResult.message || 'Profile editing is already in progress' },
            profileId
        })
        return lockResult
    }

    let existingUserId: string | undefined

    try {
        const existingResult = await readProfile('id', profileId)
        if (!existingResult.status || !existingResult.data) {
            const errorReason = existingResult.message || 'Profile not found'
            AuditService.recordAudit({
                action: 'user.profile.update.failed',
                details: { profileId, errorReason },
                profileId
            })
            return structuredReturn(false, existingResult.code || 500, errorReason)
        }

        const existingProfile = existingResult.data
        existingUserId = existingProfile.userId

        const changes: RecordChange = {}
        if (patch.status !== undefined) {
            changes.status = { former: existingProfile.status, current: patch.status }
        }
        if (patch.statusReason !== undefined) {
            changes.statusReason = {
                former: existingProfile.statusReason ?? null,
                current: patch.statusReason ?? null
            }
        }
        if (patch.isPrimary !== undefined) {
            changes.isPrimary = { former: existingProfile.isPrimary, current: patch.isPrimary }
        }

        const updateResult = await updateProfile(profileId, patch)
        if (!updateResult.status) {
            const errorReason = updateResult.message || 'Failed to edit profile'
            AuditService.recordAudit({
                action: 'user.profile.update.failed',
                details: { profileId, errorReason },
                userId: existingUserId,
                profileId
            })
            return structuredReturn(false, 500, errorReason)
        }

        AuditService.recordAudit({
            action: 'user.profile.update.success',
            details: { profileId, changes },
            userId: existingUserId,
            profileId
        })

        return structuredReturn(true, 200, 'Profile edited successfully', updateResult.data)
    } catch (err) {
        AuditService.recordAudit({
            action: 'user.profile.update.failed',
            details: { profileId, errorReason: err instanceof Error ? err.message : 'Unknown error' },
            userId: existingUserId,
            profileId
        })
        return serviceErrorHandler(err, 'service/profile', 'Error editing profile')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const findProfile = async (profileId: string) => {
    logger.debug('service/profile', 'Finding profile', { profileId })

    try {
        const readResult = await readProfile('id', profileId)
        if (!readResult.status || !readResult.data)
            return structuredReturn(false, readResult.code || 500, readResult.message || 'Failed to find profile')

        await checkProfileHasPlayer({ profileData: readResult.data })

        return structuredReturn(true, 200, 'Profile found successfully', readResult.data)
    } catch (err) {
        return serviceErrorHandler(err, 'service/profile', 'Error finding profile')
    }
}

export const findProfileWithPlayer = async (profileId: string) => {
    logger.debug('service/profile', 'Finding profile with player', { profileId })
    try {
        const readResult = await readProfileWithPlayer(profileId)
        if (!readResult.status || !readResult.data)
            return structuredReturn(
                false,
                readResult.code || 500,
                readResult.message || 'Failed to find profile with player'
            )

        // 统一在 profile 侧检查数据一致性，所有调用方自动受益
        await checkProfileHasPlayer({ profileData: readResult.data })

        return structuredReturn(true, 200, 'Profile with player found successfully', readResult.data)
    } catch (err) {
        return serviceErrorHandler(err, 'service/profile', 'Error finding profile with player')
    }
}

export const findUserProfileList = async (identity: 'username' | 'id', value: string) => {
    logger.debug('service/profile', 'Listing user profiles', { identity, value })

    try {
        const readResult = await readUserProfileList(identity, value)
        if (!readResult.status)
            return structuredReturn(false, 500, readResult.message || 'Failed to list user profiles')

        return structuredReturn(true, 200, 'User profiles retrieved successfully', readResult.data)
    } catch (err) {
        return serviceErrorHandler(err, 'service/profile', 'Error listing user profiles')
    }
}

export const findProfileList = async (offset: number = 0, limit: number = 20, filters?: ReadProfileListFilters) => {
    if (limit > 100) return structuredReturn(false, 400, 'Limit cannot exceed 100')
    logger.debug('service/profile', 'Listing profiles', { offset, limit, filters })

    try {
        const readResult = await readProfileList(offset, limit, filters)
        if (!readResult.status) return structuredReturn(false, 500, readResult.message || 'Failed to list profiles')

        return structuredReturn(true, 200, 'Profiles retrieved successfully', readResult.data)
    } catch (err) {
        return serviceErrorHandler(err, 'service/profile', 'Error listing profiles')
    }
}

export const transferPrimaryProfile = async (userId: string, pendingToSetPrimaryProfileId: string) => {
    logger.debug('service/profile', 'Transferring primary profile', { userId, pendingToSetPrimaryProfileId })
    const lockKey = buildCacheKey('user.profile.transferPrimary.lock', { userId })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        30,
        'Primary profile transfer is already in progress. Please wait.'
    )
    if (!lockResult.status) return lockResult

    try {
        const readProfileResult = await findUserProfileList('id', userId)
        if (!readProfileResult.status || !readProfileResult.data)
            return structuredReturn(
                false,
                readProfileResult.code,
                readProfileResult.message || 'Failed to read user profiles'
            )

        if (!readProfileResult.data.length) return structuredReturn(false, 404, 'No profiles found for user')

        if (!readProfileResult.data.some((profile) => profile.id === pendingToSetPrimaryProfileId)) {
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.user.profile.profileThatNotBelongToUser',
                details: { userId, profileId: pendingToSetPrimaryProfileId }
            })
            return structuredReturn(false, 403, 'This profile does not belong to the user')
        }

        const currentPrimary = readProfileResult.data.find((profile) => profile.isPrimary)

        await runInTransaction(async () => {
            //先把当前主要身份改成非主要身份
            if (currentPrimary) {
                const unsetPrimaryResult = await updateProfile(currentPrimary.id, { isPrimary: false })
                if (!unsetPrimaryResult.status)
                    throw new Error(unsetPrimaryResult.message || 'Failed to unset current primary profile')
            }

            //再把待设置的主要身份改成主要身份
            const setPrimaryResult = await updateProfile(pendingToSetPrimaryProfileId, { isPrimary: true })
            if (!setPrimaryResult.status)
                throw new Error(setPrimaryResult.message || 'Failed to set new primary profile')
        })

        AuditService.recordAudit({
            action: 'user.profile.transferPrimary',
            details: {
                userId,
                fromProfileId: currentPrimary?.id || 'none',
                toProfileId: pendingToSetPrimaryProfileId
            },
            userId
        })

        return structuredReturn(true, 200, 'Primary profile transferred successfully')
    } catch (err) {
        return serviceErrorHandler(err, 'service/profile', 'Error transferring primary profile')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const findProfileEmail = async (profileId: string) => {
    logger.debug('service/profile', 'Finding profile email', { profileId })

    try {
        const readResult = await readProfileWithUser(profileId)
        if (!readResult.status || !readResult.data?.user?.email)
            return structuredReturn(
                false,
                readResult.code || 500,
                readResult.message || 'Failed to read profile with user'
            )

        return structuredReturn(true, 200, 'Profile email found successfully', readResult.data.user.email)
    } catch (err) {
        return serviceErrorHandler(err, 'service/profile', 'Error finding profile email')
    }
}

/**
 * @description
 * 当前函数暂时没有调用方，但依旧保留，可能在未来的业务中会有调用方。
 * 该函数的主要作用是根据用户 ID 查找该用户的主要 Profile。
 * 如果该用户没有主要 Profile，或者有多个主要 Profile，则会返回错误信息。
 * 该函数还会在日志中记录相关信息，以便于调试和排查问题。
 */
export const findPrimaryProfileByUser = async (userId: string) => {
    logger.debug('service/profile', 'Finding primary profile by user', { userId })
    try {
        const readResult = await readUserProfileList('id', userId)
        if (!readResult.status)
            return structuredReturn(false, readResult.code || 500, readResult.message || 'Failed to read user profiles')

        const primaryProfile = readResult.data?.filter((profile) => profile.isPrimary)
        if (!primaryProfile || primaryProfile.length === 0)
            return structuredReturn(false, 404, 'Primary profile not found for user')

        if (primaryProfile.length !== 1) {
            // 审计信息 system.process.error，记录数据不一致的错误，方便后续排查
            AuditService.recordAudit({
                action: 'system.process.error',
                details: {
                    type: 'dataInconsistency',
                    scope: 'service/profile.findPrimaryProfileByUser',
                    errorMessage: 'Data inconsistency: Multiple primary profiles found for user',
                    context: { userId }
                },
                userId
            })

            logger.critical('service/profile', 'Data inconsistency: Multiple primary profiles found for user', {
                userId
            })
            return structuredReturn(
                false,
                500,
                'Data inconsistency: Multiple primary profiles found for user, please contact support'
            )
        }

        return structuredReturn(true, 200, 'Primary profile found successfully', primaryProfile[0])
    } catch (err) {
        return serviceErrorHandler(err, 'service/profile', 'Error finding primary profile by user')
    }
}

type CheckProfileHasPlayerParams = { profileData: Profile } | { profileArray: Profile[] }
export const checkProfileHasPlayer = async (props: CheckProfileHasPlayerParams) => {
    let isError = false
    const profiles = 'profileArray' in props ? props.profileArray : [props.profileData]

    for (const profile of profiles) {
        if (!profile.playerId) {
            AuditService.recordAudit({
                action: 'system.process.error',
                details: {
                    type: 'dataInconsistency',
                    scope: 'service/profile.checkProfileHasPlayer',
                    errorMessage: 'Data inconsistency: profile found without associated playerId',
                    context: { profileId: profile.id }
                },
                profileId: profile.id
            })
            isError = true
        }
    }

    if (isError)
        logger.critical('service/profile', 'Data inconsistency: profile found without associated playerId', {
            profiles: profiles.map((p) => p.id)
        })
}

export const findProfileListByUser = async (userId: string) => {
    logger.debug('service/profile', 'Finding profile list by user', { userId })

    try {
        const readResult = await readUserProfileList('id', userId)
        if (!readResult.status)
            return structuredReturn(false, readResult.code || 500, readResult.message || 'Failed to read user profiles')

        // 统一在 profile 侧检查数据一致性，所有调用方自动受益
        await checkProfileHasPlayer({ profileArray: readResult.data || [] })

        return structuredReturn(true, 200, 'Profile list by user found successfully', readResult.data || [])
    } catch (err) {
        return serviceErrorHandler(err, 'service/profile', 'Error finding profile list by user')
    }
}

export const isProfileExist = async (profileId: string) => {
    logger.debug('service/profile', 'Checking if profile exists', { profileId })

    try {
        const readResult = await readProfile('id', profileId)
        if (!readResult.status)
            return structuredReturn(false, readResult.code || 500, readResult.message || 'Failed to find profile')

        if (!readResult.data) return structuredReturn(false, 404, 'Profile not found')

        // 统一在 profile 侧检查数据一致性，所有调用方自动受益
        await checkProfileHasPlayer({ profileData: readResult.data })

        return structuredReturn(true, 200, 'Profile exists', { exists: true })
    } catch (err) {
        return serviceErrorHandler(err, 'service/profile', 'Error checking if profile exists')
    }
}

export const checkPlayerBelongsToUser = async (userId: string, playerId: string) => {
    logger.debug('service/profile', 'Checking if player belongs to user', { userId, playerId })

    try {
        const checkResult = await isPlayerBelongsToUser(userId, playerId)
        if (!checkResult.status)
            return structuredReturn(
                false,
                checkResult.code || 500,
                checkResult.message || 'Failed to check if player belongs to user'
            )

        return structuredReturn(true, 200, 'Check if player belongs to user successfully', {
            belongs: checkResult.data
        })
    } catch (err) {
        return serviceErrorHandler(err, 'service/profile', 'Error checking if player belongs to user')
    }
}

export const findProfileByPlayerUUID = async (playerUUID: string) => {
    logger.debug('service/profile', 'Finding profile by player', { playerId: playerUUID })

    try {
        const findResult = await readProfileByPlayerUUID(playerUUID)
        if (!findResult.status)
            return structuredReturn(
                false,
                findResult.code || 500,
                findResult.message || 'Failed to find profile by player'
            )

        return structuredReturn(true, 200, 'Profile found by player', findResult.data)
    } catch (err) {
        return serviceErrorHandler(err, 'service/profile', 'Error finding profile by player')
    }
}
