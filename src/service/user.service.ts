import { Prisma } from '@generated/prisma/browser'
import { AuditValue } from '@passport-types/audit.type'
import { buildCacheKey } from '@passport-types/cache.type'
import { batchDeleteProfileAuthorizedAppsByUser, batchDeleteUserAuthorizedApps } from '@repo/app.repo'
import { runInTransaction } from '@repo/index.repo'
import { batchDeleteProfilesByUser } from '@repo/profile.repo'
import {
    deleteUser,
    insertUser,
    isUserRegisterable,
    readUser,
    readUserList,
    ReadUserListFilters,
    readUserWithPasswd,
    updateUser,
    UpdateUserPatch
} from '@repo/user.repo'
import { AuthRegistrationData } from '@schema/auth.schema'
import { AuditService } from '@service/audit.service'
import { checkPasswd, hashPasswd } from '@service/passwd.service'
import { revokeAllSessionsForUser } from '@service/session.service'
import { normalizeEmail, omitDeepKeys, structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { lockOperation, unlockOperation } from '@util/lock.util'
import { logger } from '@util/logger.util'
import { generateUsername } from '@util/user.util'
import { randomUUID } from 'crypto'

export const createUser = async (userData: AuthRegistrationData) => {
    const email = normalizeEmail(userData.email)
    logger.debug('service/user', 'Creating user', { email, username: userData.username })

    const { password } = userData
    const lockKey = buildCacheKey('user.create.lock', { email })
    const lockToken = randomUUID()
    let username = userData.username

    if (!userData.email || !userData.password) {
        return structuredReturn(false, 400, 'Email and password are required')
    }

    const lockResult = await lockOperation(lockKey, lockToken, 30, 'User creation is already in progress. Please wait.')
    if (!lockResult.status) return lockResult

    try {
        const passwdCheckResult = await checkPasswd(password)
        if (!passwdCheckResult.status) {
            // 审计操作 user.account.register.failed
            AuditService.recordAudit({
                action: 'user.account.register.failed',
                details: {
                    identifier: email,
                    errorReason: passwdCheckResult.message || 'Password does not meet requirements'
                }
            })
            return structuredReturn(false, 400, passwdCheckResult.message || 'Password does not meet requirements')
        }

        if (!username) {
            const usernameResult = await generateUsername()
            if (!usernameResult.status || !usernameResult.data) {
                // 审计操作 user.account.register.failed
                AuditService.recordAudit({
                    action: 'user.account.register.failed',
                    details: {
                        identifier: email,
                        errorReason: usernameResult.message || 'Failed to generate username'
                    }
                })

                return structuredReturn(false, 500, usernameResult.message || 'Failed to generate username')
            }
            username = usernameResult.data as string
        }

        const passwdHashResult = await hashPasswd(password)
        if (!passwdHashResult.status || !passwdHashResult.data)
            return structuredReturn(false, 500, passwdHashResult.message || 'Failed to hash password')

        const hashedPasswd = passwdHashResult.data as string
        const insertResult = await insertUser(email, username, hashedPasswd)
        if (!insertResult.status) return structuredReturn(false, 500, insertResult.message || 'Failed to create user')

        const safeUsrData = omitDeepKeys(insertResult.data, ['password'])

        // 审计操作 user.account.register.success
        AuditService.recordAudit({
            action: 'user.account.register.success',
            details: { userId: safeUsrData!.id }
        })
        return structuredReturn(true, 201, 'User created successfully', safeUsrData)
    } catch (err) {
        return serviceErrorHandler(err, 'service/user', 'Error creating user')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const removeUser = async (userId: string, reason: string) => {
    logger.debug('service/user', 'Removing user', { userId })

    const lockKey = buildCacheKey('user.delete.lock', { userId })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        60 * 60,
        'User deletion is already in progress. Please wait.'
    )
    if (!lockResult.status) return lockResult

    try {
        const isUserExistResult = await readUser('id', userId)
        if (!isUserExistResult.status)
            return structuredReturn(false, isUserExistResult.code || 500, isUserExistResult.message || 'User not found')

        await runInTransaction(async () => {
            // 第一步：硬删除 Profile 授权的 App 关联记录（ProfileAuthorizedApp）
            const profileAuthAppDelResult = await batchDeleteProfileAuthorizedAppsByUser(userId, 'delAll')
            if (!profileAuthAppDelResult.status)
                throw new Error(profileAuthAppDelResult.message || 'Failed to delete authorized apps for user profiles')

            // 第二步：标记删除 Profile 记录
            const profileDelResult = await batchDeleteProfilesByUser(userId, 'delAll')
            if (!profileDelResult.status) throw new Error(profileDelResult.message || 'Failed to delete user profiles')

            // 第三步：标记删除 User 授权的 App 关联记录（UserAuthorizedApp）
            const userAuthAppDelResult = await batchDeleteUserAuthorizedApps(userId, 'delAll')
            if (!userAuthAppDelResult.status)
                throw new Error(userAuthAppDelResult.message || 'Failed to delete authorized apps for user')

            // 第四步：标记删除 User 记录
            const userDelResult = await deleteUser(userId)
            if (!userDelResult.status) throw new Error(userDelResult.message || 'Failed to delete user')
        })

        // 审计操作 user.account.delete
        AuditService.recordAudit({
            action: 'user.account.delete.success',
            details: { userId, reason },
            userId
        })

        // 撤销用户所有会话，确保安全
        await revokeAllSessionsForUser(userId)

        return structuredReturn(true, 200, 'User removed successfully')
    } catch (err) {
        // 审计操作 user.account.delete.failed
        AuditService.recordAudit({
            action: 'user.account.delete.failed',
            details: {
                userId,
                errorReason: err instanceof Error ? err.message : 'Unknown error'
            },
            userId
        })
        return serviceErrorHandler(err, 'service/user', 'Error removing user')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const editUser = async (userId: string, patch: UpdateUserPatch) => {
    const normalizedPatch: UpdateUserPatch = patch.email ? { ...patch, email: normalizeEmail(patch.email) } : patch
    logger.debug('service/user', 'Editing user', {
        userId,
        updateData: { ...normalizedPatch, password: normalizedPatch.password ? '******' : undefined }
    })

    const lockKey = buildCacheKey('user.update.lock', { userId })
    const lockToken = randomUUID()
    const lockResult = await lockOperation(lockKey, lockToken, 30, 'User update is already in progress. Please wait.')
    if (!lockResult.status) {
        AuditService.recordAudit({
            action: 'user.account.update.failed',
            details: { userId, errorReason: lockResult.message || 'User update is already in progress' },
            userId
        })
        return lockResult
    }

    try {
        const isUserExistResult = await readUser('id', userId)
        if (!isUserExistResult.status) {
            const errorReason = isUserExistResult.message || 'User not found'
            AuditService.recordAudit({
                action: 'user.account.update.failed',
                details: { userId, errorReason },
                userId
            })
            return structuredReturn(false, isUserExistResult.code || 500, errorReason)
        }

        const userData = isUserExistResult.data!

        let hashedPasswd: string | undefined
        if (normalizedPatch.password) {
            const passwdCheckResult = await checkPasswd(normalizedPatch.password)
            if (!passwdCheckResult.status) {
                const errorReason = passwdCheckResult.message || 'Password does not meet requirements'
                AuditService.recordAudit({
                    action: 'user.account.update.failed',
                    details: { userId, errorReason },
                    userId
                })
                return structuredReturn(false, 400, errorReason)
            }

            const passwdHashResult = await hashPasswd(normalizedPatch.password)
            if (!passwdHashResult.status || !passwdHashResult.data) {
                const errorReason = passwdHashResult.message || 'Failed to hash password'
                AuditService.recordAudit({
                    action: 'user.account.update.failed',
                    details: { userId, errorReason },
                    userId
                })
                return structuredReturn(false, 500, errorReason)
            }

            hashedPasswd = passwdHashResult.data as string
        }

        const finalUpdateData: UpdateUserPatch = {
            ...(normalizedPatch.email && { email: normalizedPatch.email }),
            ...(normalizedPatch.username && { username: normalizedPatch.username }),
            ...(hashedPasswd && { password: hashedPasswd }),
            ...(normalizedPatch.displayName && { displayName: normalizedPatch.displayName }),
            updatedAt: new Date()
        }

        const updateResult = await updateUser(userId, finalUpdateData)
        if (!updateResult.status) {
            const errorReason = updateResult.message || 'Failed to update user'
            AuditService.recordAudit({
                action: 'user.account.update.failed',
                details: { userId, errorReason },
                userId
            })
            return structuredReturn(false, 500, errorReason)
        }

        // 这些字段的更新不记录到变更详情中
        const excludedFields = ['lastLoginAt']
        const changes = Object.fromEntries(
            Object.entries(normalizedPatch)
                .filter(([key]) => !excludedFields.includes(key))
                .map(([key, value]) =>
                    key === 'password'
                        ? [
                              key,
                              {
                                  former: '******',
                                  current: '******'
                              }
                          ]
                        : [
                              key,
                              {
                                  former: (userData[key as keyof typeof userData] as AuditValue) ?? null,
                                  current: value as AuditValue
                              }
                          ]
                )
        )

        AuditService.recordAudit({
            action: 'user.account.update.success',
            details: {
                userId,
                changes
            },
            userId
        })

        const safeUsrData = omitDeepKeys(updateResult.data, ['password'])
        return structuredReturn(true, 200, 'User updated successfully', safeUsrData)
    } catch (err) {
        AuditService.recordAudit({
            action: 'user.account.update.failed',
            details: { userId, errorReason: err instanceof Error ? err.message : 'Unknown error' },
            userId
        })
        return serviceErrorHandler(err, 'service/user', 'Error editing user')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const findUser = async (identifier: 'email' | 'username' | 'id', value: string) => {
    logger.debug('service/user', 'Finding user', { identifier, value })

    try {
        const findResult = await readUser(identifier, value)
        if (!findResult.status)
            return structuredReturn(false, findResult.code || 500, findResult.message || 'Failed to find user')

        // =================================================================
        // 如果你在Model里面加了新的敏感字段，请在这里补充，以防止泄露
        const keysToOmit = ['password'] as const satisfies readonly (keyof Prisma.UserModel)[]
        // =================================================================

        const safeUsrData = omitDeepKeys(findResult.data, keysToOmit)
        return structuredReturn(true, 200, 'User found successfully', safeUsrData)
    } catch (err) {
        return serviceErrorHandler(err, 'service/user', 'Error finding user')
    }
}

export const findUserList = async (
    offset: number = 0,
    limit: number = 20,
    showDel: boolean = false,
    filters?: ReadUserListFilters
) => {
    logger.debug('service/user', 'Listing users', { offset, limit, showDel, filters })
    if (limit > 100) return structuredReturn(false, 400, 'Limit cannot exceed 100')

    try {
        const readResult = await readUserList(offset, limit, showDel, filters)
        if (!readResult.status)
            return structuredReturn(false, readResult.code || 500, readResult.message || 'Failed to list users')

        return structuredReturn(true, 200, 'Users retrieved successfully', readResult.data)
    } catch (err) {
        return serviceErrorHandler(err, 'service/user', 'Error listing users')
    }
}

export const findUserPasswd = async (identifier: 'email' | 'username' | 'id', value: string) => {
    logger.debug('service/user', 'Finding user password', { identifier, value })

    try {
        const findResult = await readUserWithPasswd(identifier, value)

        if (!findResult.status)
            return structuredReturn(false, findResult.code || 500, findResult.message || 'Failed to find user')

        if (!findResult.data) return structuredReturn(true, 404, 'User not found', null)

        return structuredReturn(true, 200, 'User password retrieved successfully', {
            userId: findResult.data.id,
            password: findResult.data.password
        })
    } catch (err) {
        return serviceErrorHandler(err, 'service/user', 'Error finding user password')
    }
}

export const recordUserLastLogin = async (userId: string) => {
    logger.debug('service/user', 'Recording user last login time', { userId, timestamp: Date.now() })

    try {
        const timestamp = new Date()
        const updateResult = await updateUser(userId, { lastLoginAt: timestamp })
        if (!updateResult.status || !updateResult.data)
            return structuredReturn(
                false,
                updateResult.code || 500,
                updateResult.message || 'Failed to update user last login time'
            )

        return structuredReturn(true, 200, 'User last login time updated successfully', updateResult.data)
    } catch (err) {
        return serviceErrorHandler(err, 'service/user', 'Error editing user last login time')
    }
}

export const isDataUnique = async (email: string, username?: string) => {
    const normalizedEmail = normalizeEmail(email)
    logger.debug('service/user', 'Checking if user is registerable', { email: normalizedEmail, username })
    try {
        const isRegisterable = await isUserRegisterable(normalizedEmail, username)
        if (!isRegisterable.status)
            return structuredReturn(
                false,
                isRegisterable.code || 500,
                isRegisterable.message || 'Failed to check if user is registerable',
                { isUnique: false }
            )

        if (isRegisterable.data?.isRegisterable === false) {
            return structuredReturn(true, 409, 'User is not registerable', { isUnique: false })
        }

        return structuredReturn(true, 200, 'User registrability checked successfully', { isUnique: true })
    } catch (err) {
        return serviceErrorHandler(err, 'service/user', 'Error checking if user is registerable')
    }
}
