import { Profile } from '@generated/prisma/browser'
import { ProfileStatus } from '@generated/prisma/enums'
import { ProfileUpdateInput, ProfileWhereInput } from '@generated/prisma/models'
import { db } from '@repo/index.repo'
import { structuredReturn } from '@util/common.util'
import { repoErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const insertProfile = async (userId: string, playerId: string, isPrimary: boolean) => {
    logger.debug('repo/profile', 'Inserting profile', { userId, playerId, isPrimary })
    try {
        const profile = await db.profile.create({
            data: {
                isPrimary: isPrimary,
                user: { connect: { id: userId } },
                player: { connect: { uuid: playerId } }
            }
        })

        logger.debug('repo/profile', 'Profile inserted successfully', { profile })
        return structuredReturn(true, 200, 'Profile inserted successfully', profile)
    } catch (error) {
        return repoErrorHandler(error, 'repo/profile', 'Error inserting profile')
    }
}

export const deleteProfile = async (profileId: string) => {
    logger.debug('repo/profile', 'Deleting profile', { profileId })
    try {
        const profile = await db.profile.update({
            where: {
                id: profileId
            },
            data: {
                playerId: null,
                status: 'inactive',
                deletedAt: new Date()
            }
        })
        logger.debug('repo/profile', 'Profile deleted successfully', { profileId })
        return structuredReturn(true, 200, 'Profile deleted successfully', profile)
    } catch (error) {
        return repoErrorHandler(error, 'repo/profile', 'Error deleting profile')
    }
}

export type ProfileUpdatePatch = Partial<Pick<Profile, 'status' | 'statusReason' | 'isPrimary' | 'updatedAt'>>

export const updateProfile = async (profileId: string, patch: ProfileUpdatePatch) => {
    logger.debug('repo/profile', 'Updating profile', { profileId, patch })

    const { status, statusReason, isPrimary } = patch

    const dataToUpdate = {
        ...(isPrimary !== undefined && { isPrimary }),
        ...(status !== undefined && { status }),
        ...(statusReason !== undefined && { statusReason }),
        updatedAt: new Date()
    } satisfies ProfileUpdateInput

    try {
        const profile = await db.profile.update({
            where: { id: profileId },
            data: { ...dataToUpdate }
        })
        logger.debug('repo/profile', 'Profile updated successfully', { profile })
        return structuredReturn(true, 200, 'Profile updated successfully', profile)
    } catch (error) {
        return repoErrorHandler(error, 'repo/profile', 'Error updating profile')
    }
}

export const readProfile = async (identifier: 'id' | 'playerId', value: string) => {
    logger.debug('repo/profile', 'Reading profile', { identifier, value })
    try {
        const whereField = identifier === 'id' ? { id: value } : { playerId: value }

        const profile = await db.profile.findUnique({
            where: {
                ...whereField,
                deletedAt: null
            }
        })
        if (!profile) return structuredReturn(true, 404, 'Profile not found', null)

        return structuredReturn(true, 200, 'Profile found successfully', profile)
    } catch (error) {
        return repoErrorHandler(error, 'repo/profile', 'Error reading profile')
    }
}

export const readProfileDetail = async (profileId: string) => {
    logger.debug('repo/profile', 'Reading profile detail', { profileId })
    try {
        const profile = await db.profile.findUnique({
            where: {
                id: profileId,
                deletedAt: null
            },
            include: {
                player: true,
                user: {
                    select: {
                        id: true,
                        username: true,
                        email: true,
                        displayName: true,
                        status: true,
                        globalRole: true
                    }
                }
            }
        })
        if (!profile) return structuredReturn(true, 404, 'Profile not found', null)

        return structuredReturn(true, 200, 'Profile detail read successfully', profile)
    } catch (error) {
        return repoErrorHandler(error, 'repo/profile', 'Error reading profile detail')
    }
}

export interface ReadProfileListFilters {
    userId?: string
    status?: ProfileStatus
    search?: string
    includeDeleted?: boolean
}

export const readProfileList = async (offset: number = 0, limit: number = 20, filters?: ReadProfileListFilters) => {
    logger.debug('repo/profile', 'Reading profile list', { offset, limit, filters })
    try {
        const where: ProfileWhereInput = {
            ...(filters?.includeDeleted ? {} : { deletedAt: null }),
            ...(filters?.userId && { userId: filters.userId }),
            ...(filters?.status && { status: filters.status }),
            ...(filters?.search && {
                player: {
                    OR: [
                        { playerName: { contains: filters.search, mode: 'insensitive' } },
                        { uuid: { contains: filters.search, mode: 'insensitive' } }
                    ]
                }
            })
        }

        const [total, profiles] = await Promise.all([
            db.profile.count({ where }),
            db.profile.findMany({
                where,
                skip: offset,
                take: limit,
                orderBy: {
                    createdAt: 'desc'
                },
                include: {
                    player: true,
                    user: {
                        select: {
                            id: true,
                            username: true,
                            email: true,
                            displayName: true,
                            status: true,
                            globalRole: true
                        }
                    }
                }
            })
        ])
        return structuredReturn(true, 200, 'Profile list read successfully', {
            items: profiles,
            total,
            offset,
            limit
        })
    } catch (error) {
        return repoErrorHandler(error, 'repo/profile', 'Error reading profile list')
    }
}

export const countProfileByUser = async (userId: string) => {
    logger.debug('repo/profile', 'Counting profiles by userId', { userId })
    try {
        const count = await db.profile.count({
            where: {
                userId: userId,
                deletedAt: null
            }
        })
        return structuredReturn(true, 200, 'Profile count by user read successfully', count)
    } catch (error) {
        return repoErrorHandler(error, 'repo/profile', 'Error counting profiles by userId')
    }
}

export const readProfileByUser = async (userId: string) => {
    logger.debug('repo/profile', 'Reading profiles by userId', { userId })
    try {
        const profiles = await db.profile.findMany({
            where: {
                userId: userId,
                deletedAt: null
            }
        })
        if (!profiles || profiles.length === 0) return structuredReturn(false, 404, 'No profiles found for this user')

        return structuredReturn(true, 200, 'Profiles found successfully', profiles)
    } catch (error) {
        return repoErrorHandler(error, 'repo/profile', 'Error reading profiles by userId')
    }
}

export const readProfileWithUser = async (profileId: string) => {
    logger.debug('repo/profile', 'Reading profile with user', { profileId })
    try {
        const profile = await db.profile.findUnique({
            where: {
                id: profileId,
                deletedAt: null
            },
            include: {
                user: {
                    select: {
                        id: true,
                        username: true,
                        email: true,
                        displayName: true,
                        deletedAt: true
                    }
                }
            }
        })
        if (!profile) return structuredReturn(true, 404, 'Profile not found', null)

        const { deletedAt: _userDeletedAt, ...userWithoutDeletedAt } = profile.user
        const safeProfile = {
            ...profile,
            user: _userDeletedAt ? null : userWithoutDeletedAt
        }

        return structuredReturn(true, 200, 'Profile with user read successfully', safeProfile)
    } catch (error) {
        return repoErrorHandler(error, 'repo/profile', 'Error reading profile with user')
    }
}

export const readProfileWithPlayer = async (profileId: string) => {
    logger.debug('repo/profile', 'Reading profile with player', { profileId })
    try {
        const profile = await db.profile.findUnique({
            where: {
                id: profileId,
                deletedAt: null
            },
            include: {
                player: true
            }
        })

        if (!profile) return structuredReturn(true, 404, 'Profile not found', null)

        if (!profile.player) {
            return structuredReturn(true, 404, 'Player not found for this profile', null)
        }

        return structuredReturn(true, 200, 'Profile with player read successfully', profile)
    } catch (error) {
        return repoErrorHandler(error, 'repo/profile', 'Error reading profile with player')
    }
}

export const readProfileWithUserAndPlayer = async (profileId: string) => {
    logger.debug('repo/profile', 'Reading profile with user and player', { profileId })
    try {
        const profile = await db.profile.findUnique({
            where: {
                id: profileId,
                deletedAt: null
            },
            include: {
                user: {
                    select: {
                        id: true,
                        username: true,
                        email: true,
                        displayName: true,
                        deletedAt: true
                    }
                },
                player: true
            }
        })
        if (!profile) return structuredReturn(true, 404, 'Profile not found', null)
        if (!profile.user || profile.user.deletedAt)
            return structuredReturn(true, 404, 'User not found for this profile', null)
        if (!profile.player) return structuredReturn(true, 404, 'Player not found for this profile', null)

        const { deletedAt: _userDeletedAt, ...userWithoutDeletedAt } = profile.user
        const safeProfile = {
            ...profile,
            user: userWithoutDeletedAt
        }

        return structuredReturn(true, 200, 'Profile with user and player read successfully', safeProfile)
    } catch (error) {
        return repoErrorHandler(error, 'repo/profile', 'Error reading profile with user and player')
    }
}

export const isPlayerBelongsToUser = async (userId: string, playerId: string) => {
    logger.debug('repo/profile', 'Checking if player belongs to user', { userId, playerId })

    try {
        const profile = await db.profile.findFirst({
            where: {
                userId,
                playerId,
                deletedAt: null
            }
        })

        return structuredReturn(true, 200, 'Player ownership check completed successfully', !!profile)
    } catch (error) {
        return repoErrorHandler(error, 'repo/profile', 'Error checking if player belongs to user')
    }
}

type ProfileBatchDeleteParams =
    [userId: string, deleteType: 'delAll'] | [userId: string, deleteType: 'delMany', profileIds: [string, ...string[]]]

export const batchDeleteProfilesByUser = async (...[userId, deleteType, profileIds]: ProfileBatchDeleteParams) => {
    logger.debug('repo/profile', 'Batch deleting profiles by user', { userId, deleteType, profileIds })

    if (deleteType === 'delMany' && (!profileIds || profileIds.length === 0))
        return structuredReturn(false, 400, 'Profile IDs must be provided for delMany type')

    const whereField = deleteType === 'delMany' ? { id: { in: profileIds } } : {}

    try {
        const deleteResult = await db.profile.updateMany({
            where: {
                userId: userId,
                ...whereField,
                deletedAt: null
            },
            data: {
                playerId: null,
                status: 'inactive',
                deletedAt: new Date()
            }
        })

        logger.debug('repo/profile', 'Profiles batch deleted successfully', { deleteResult })
        return structuredReturn(true, 200, 'Profiles batch deleted successfully')
    } catch (error) {
        return repoErrorHandler(error, 'repo/profile', 'Error batch deleting profiles by user')
    }
}
