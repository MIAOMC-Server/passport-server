import { User } from '@generated/prisma/browser'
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
                email: email.toLowerCase(),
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
                password: 'USER_DELETED',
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
        'email' | 'username' | 'displayName' | 'password' | 'globalRole' | 'lastLoginAt' | 'status' | 'updatedAt'
    >
>

export const updateUser = async (userId: string, patch: UpdateUserPatch) => {
    logger.debug('repo/user', 'Updating user', { userId, patch })

    try {
        const dataToUpdate = Object.fromEntries(
            Object.entries(patch).filter(([, value]) => value !== null && value !== undefined)
        ) satisfies UpdateUserPatch

        const { email, ...otherFields } = dataToUpdate

        const finalDataToUpdate = email ? { ...otherFields, email: String(email).toLowerCase() } : otherFields

        const user = await db.user.update({
            where: { id: userId },
            data: finalDataToUpdate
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
            identifier === 'username'
                ? { username: value }
                : identifier === 'email'
                  ? { email: value.toLowerCase() }
                  : { id: value }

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
            identifier === 'username'
                ? { username: value }
                : identifier === 'email'
                  ? { email: value.toLowerCase() }
                  : { id: value }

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

export const readUserList = async (offset: number, limit: number, showDel: boolean) => {
    logger.debug('repo/user', 'Reading user list', { offset, limit, showDel })

    try {
        const users = await db.user.findMany({
            where: {
                ...(showDel ? null : { deletedAt: null })
            },
            skip: offset,
            take: limit
        })

        if (users.length < 1) return structuredReturn(true, 200, 'Empty user list', [])

        const safeUsers = users.map((user) => omitDeepKeys(user, ['password']))
        return structuredReturn(true, 200, 'User list retrieved successfully', safeUsers)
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

    let whereField: UserWhereInput = { email: email.toLowerCase() }
    if (username) whereField = { OR: [{ email: email.toLowerCase() }, { username }] }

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

export const readUserAuthorizedApps = async (userId: string) => {
    logger.debug('repo/user', 'Reading user authorized apps', { userId })
    try {
        const apps = await db.userAuthorizedApp.findMany({
            where: {
                userId
            }
        })
        return structuredReturn(true, 200, 'User authorized apps retrieved successfully', apps)
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when reading user authorized apps')
    }
}

export const isUserAuthorizedForApp = async (userId: string, appId: string) => {
    logger.debug('repo/user', 'Checking if user is authorized for app', { userId, appId })
    try {
        const count = await db.userAuthorizedApp.count({
            where: {
                userId,
                appId
            }
        })

        return structuredReturn(true, 200, 'User authorization for app checked successfully', {
            isAuthorized: count > 0
        })
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when checking if user is authorized for app')
    }
}

export const deleteUserAuthorizedApp = async (userId: string, appId: string) => {
    logger.debug('repo/user', 'Deleting user authorized app', { userId, appId })
    try {
        const deleteResult = await db.userAuthorizedApp.delete({
            where: {
                userId_appId: {
                    userId,
                    appId
                }
            }
        })
        logger.debug('repo/user', 'User authorized app deleted successfully', { deleteResult })
        return structuredReturn(true, 200, 'User authorized app deleted successfully')
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when deleting user authorized app')
    }
}

type BatchDeleteParams =
    [userId: string, deleteType: 'delAll'] | [userId: string, deleteType: 'delMany', appIds: [string, ...string[]]]

export const batchDeleteUserAuthorizedApps = async (...[userId, deleteType, appIds]: BatchDeleteParams) => {
    logger.debug('repo/user', 'Batch deleting user authorized apps', { userId, appIds })

    if (deleteType === 'delMany' && appIds.length === 0)
        return structuredReturn(false, 400, 'No app IDs provided for batch deletion')

    const whereField = deleteType === 'delMany' ? { appId: { in: appIds } } : {}

    try {
        const deleteResult = await db.userAuthorizedApp.deleteMany({
            where: {
                userId,
                ...whereField
            }
        })
        logger.debug('repo/user', 'User authorized apps batch deleted successfully', { deleteResult })
        return structuredReturn(true, 200, 'User authorized apps batch deleted successfully')
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when batch deleting user authorized apps')
    }
}
