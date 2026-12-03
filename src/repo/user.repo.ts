import { User } from '@generated/prisma/browser'
import { UserGlobalRole, UserStatus } from '@generated/prisma/enums'
import { ProfileWhereInput, UserWhereInput, UserWhereUniqueInput } from '@generated/prisma/models'
import { db } from '@repo/index.repo'
import { omitDeepKeys, structuredReturn } from '@util/common.util'
import { repoErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const insertUser = async (email: string, username: string, passwdHash: string) => {
    logger.debug('repo/user', 'Inserting user', { email, username })

    try {
        const user = await db.user.create({
            data: {
                email,
                username,
                password: passwdHash,
                displayName: username
            }
        })

        const safeUser = omitDeepKeys(user, ['password'])

        logger.debug('repo/user', 'User inserted successfully', { safeUser })
        return structuredReturn(true, 200, 'User inserted successfully', safeUser)
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when inserting user')
    }
}

export const deleteUser = async (userId: string) => {
    logger.debug('repo/user', 'Deleting user', { userId })
    try {
        const deleteResult = await db.user.update({
            where: {
                id: userId
            },
            data: {
                deletedAt: new Date(),
                email: `${userId}_deleted@passport.local`,
                password: '',
                displayName: `Del_${userId}`
            }
        })

        logger.debug('repo/user', 'User deleted successfully', { deleteResult })
        return structuredReturn(true, 200, 'User deleted successfully')
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when deleting user')
    }
}

export type UpdateUserPatch = Partial<
    Pick<
        User,
        | 'email'
        | 'username'
        | 'displayName'
        | 'password'
        | 'globalRole'
        | 'lastLoginAt'
        | 'status'
        | 'statusReason'
        | 'updatedAt'
    >
>

export const updateUser = async (userId: string, patch: UpdateUserPatch) => {
    logger.debug('repo/user', 'Updating user', { userId, patch })

    try {
        const dataToUpdate = Object.fromEntries(
            Object.entries(patch).filter(([key, value]) => {
                if (key === 'statusReason') return value !== undefined
                return value !== null && value !== undefined
            })
        ) satisfies UpdateUserPatch

        const user = await db.user.update({
            where: { id: userId },
            data: dataToUpdate
        })

        const safeUser = omitDeepKeys(user, ['password'])

        logger.debug('repo/user', 'User updated successfully', { safeUser })

        return structuredReturn(true, 200, 'User updated successfully', safeUser)
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when updating user')
    }
}

export const readUser = async (identifier: 'username' | 'id' | 'email', value: string) => {
    logger.debug('repo/user', 'Reading user', { identifier, value: '[REDACTED]' })
    try {
        const whereField: UserWhereUniqueInput =
            identifier === 'username' ? { username: value } : identifier === 'email' ? { email: value } : { id: value }

        const user = await db.user.findUnique({
            where: {
                ...whereField,
                deletedAt: null
            }
        })

        if (!user) return structuredReturn(true, 404, 'User not found', null)

        const safeUser = omitDeepKeys(user, ['password'])

        return structuredReturn(true, 200, 'User read successfully', safeUser)
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when reading user')
    }
}

export const readUserWithPasswd = async (identifier: 'username' | 'id' | 'email', value: string) => {
    logger.debug('repo/user', 'Reading user with password', { identifier, value })
    try {
        const whereField: UserWhereUniqueInput =
            identifier === 'username' ? { username: value } : identifier === 'email' ? { email: value } : { id: value }

        const user = await db.user.findUnique({
            where: {
                ...whereField,
                deletedAt: null
            }
        })

        if (!user) return structuredReturn(true, 404, 'User not found', null)

        return structuredReturn(true, 200, 'User read successfully', user)
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when reading user')
    }
}

export interface ReadUserListFilters {
    search?: string
    status?: UserStatus
    globalRole?: UserGlobalRole
}

export const readUserList = async (
    offset: number = 0,
    limit: number = 20,
    showDel: boolean = false,
    filters?: ReadUserListFilters
) => {
    logger.debug('repo/user', 'Reading user list', { offset, limit, showDel, filters })

    try {
        const where: UserWhereInput = {
            ...(showDel ? {} : { deletedAt: null }),
            ...(filters?.status && { status: filters.status }),
            ...(filters?.globalRole && { globalRole: filters.globalRole }),
            ...(filters?.search && {
                OR: [
                    { email: { contains: filters.search, mode: 'insensitive' } },
                    { username: { contains: filters.search, mode: 'insensitive' } },
                    { displayName: { contains: filters.search, mode: 'insensitive' } }
                ]
            })
        }

        const [total, users] = await Promise.all([
            db.user.count({ where }),
            db.user.findMany({
                where,
                skip: offset,
                take: limit,
                orderBy: { createdAt: 'desc' },
                include: {
                    _count: {
                        select: {
                            profiles: { where: { deletedAt: null } },
                            ownedApps: { where: { deletedAt: null } }
                        }
                    }
                }
            })
        ])

        const safeUsers = users.map((user) => omitDeepKeys(user, ['password']))
        return structuredReturn(true, 200, 'User list retrieved successfully', {
            items: safeUsers,
            total,
            offset,
            limit
        })
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when reading user list')
    }
}

export const readUserProfileList = async (identifier: 'username' | 'id', value: string) => {
    logger.debug('repo/user', 'Reading user with profiles', { identifier, value })
    try {
        const whereField: ProfileWhereInput =
            identifier === 'username' ? { user: { username: value } } : { user: { id: value } }

        const profiles = await db.profile.findMany({
            where: {
                ...whereField,
                deletedAt: null
            },
            include: {
                player: true
            }
        })
        if (profiles.length < 1) return structuredReturn(true, 200, 'Empty user profile list', [])
        return structuredReturn(true, 200, 'User profiles retrieved successfully', profiles)
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when reading user profiles')
    }
}

export const isUserRegisterable = async (email: string, username?: string) => {
    logger.debug('repo/user', 'Checking if user is registerable', { email, username })
    let whereField: UserWhereInput = { email }
    if (username) whereField = { OR: [{ email }, { username }] }

    try {
        const checkResult = await db.user.count({
            where: {
                ...whereField,
                deletedAt: null
            }
        })

        return structuredReturn(true, 200, 'User registrability checked successfully', {
            isRegisterable: checkResult === 0
        })
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when checking if user is registerable')
    }
}

export const countUserProfiles = async (userId: string) => {
    logger.debug('repo/user', 'Counting user profiles', { userId })
    try {
        const count = await db.profile.count({
            where: {
                userId,
                deletedAt: null
            }
        })

        return structuredReturn(true, 200, 'User profiles counted successfully', { count })
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when counting user profiles')
    }
}
