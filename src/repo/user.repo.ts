import { User } from '@generated/prisma/browser'
import { UserGlobalRole, UserStatus } from '@generated/prisma/enums'
import { ProfileWhereInput, UserWhereInput, UserWhereUniqueInput } from '@generated/prisma/models'
import { db } from '@repo/index.repo'
import { normalizeEmail, omitDeepKeys, structuredReturn } from '@util/common.util'
import { repoErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const insertUser = async (email: string, username: string, passwdHash: string) => {
    const normalizedEmail = normalizeEmail(email)
    logger.debug('repo/user', 'Inserting user', { email: normalizedEmail, username })

    try {
        const user = await db.user.create({
            data: {
                email: normalizedEmail,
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
    const normalizedPatch: UpdateUserPatch = patch.email ? { ...patch, email: normalizeEmail(patch.email) } : patch
    logger.debug('repo/user', 'Updating user', {
        userId,
        patch: { ...normalizedPatch, ...(normalizedPatch.password !== undefined ? { password: '[REDACTED]' } : {}) }
    })

    try {
        const dataToUpdate = Object.fromEntries(
            Object.entries(normalizedPatch).filter(([key, value]) => {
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

/**
 * 带 CAS 条件的密码哈希静默迁移更新：
 * 仅当数据库中的当前密码哈希与 expectedCurrentHash 完全一致时才写入 newHash，
 * 避免登录校验窗口期内与用户改密/找回密码产生竞态覆盖。
 */
export const migrateUserPasswdHash = async (userId: string, expectedCurrentHash: string, newHash: string) => {
    logger.debug('repo/user', 'Migrating user password hash with CAS check', { userId })

    try {
        const result = await db.user.updateMany({
            where: {
                id: userId,
                password: expectedCurrentHash,
                deletedAt: null
            },
            data: {
                password: newHash
            }
        })

        return structuredReturn(true, 200, 'Password hash migration completed', { updated: result.count > 0 })
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when migrating user password hash')
    }
}

/**
 * 按标识读取用户记录。
 *
 * 邮箱统一按小写查询，并额外做一次大小写不敏感匹配，
 * 以兼容历史上直接按用户输入原样落库的混合大小写邮箱。
 */
const findUserRecord = async (identifier: 'username' | 'id' | 'email', value: string) => {
    if (identifier === 'email') {
        const email = normalizeEmail(value)
        const exactMatch = await db.user.findUnique({
            where: {
                email,
                deletedAt: null
            }
        })
        if (exactMatch) return exactMatch

        return db.user.findFirst({
            where: {
                email: { equals: email, mode: 'insensitive' },
                deletedAt: null
            },
            orderBy: { createdAt: 'asc' }
        })
    }

    const whereField: UserWhereUniqueInput = identifier === 'username' ? { username: value } : { id: value }

    return db.user.findUnique({
        where: {
            ...whereField,
            deletedAt: null
        }
    })
}

export const readUser = async (identifier: 'username' | 'id' | 'email', value: string) => {
    logger.debug('repo/user', 'Reading user', { identifier, value: '[REDACTED]' })
    try {
        const user = await findUserRecord(identifier, value)

        if (!user) return structuredReturn(true, 404, 'User not found', null)

        const safeUser = omitDeepKeys(user, ['password'])

        return structuredReturn(true, 200, 'User read successfully', safeUser)
    } catch (error) {
        return repoErrorHandler(error, 'repo/user', 'Error when reading user')
    }
}

export const readUserWithPasswd = async (identifier: 'username' | 'id' | 'email', value: string) => {
    logger.debug('repo/user', 'Reading user with password', { identifier, value: '[REDACTED]' })
    try {
        const user = await findUserRecord(identifier, value)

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
    const normalizedEmail = normalizeEmail(email)
    logger.debug('repo/user', 'Checking if user is registerable', { email: normalizedEmail, username })
    const emailWhere = {
        email: { equals: normalizedEmail, mode: 'insensitive' }
    } satisfies UserWhereInput
    let whereField: UserWhereInput = emailWhere
    if (username) whereField = { OR: [emailWhere, { username }] }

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
