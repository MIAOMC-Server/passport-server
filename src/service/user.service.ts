import { Prisma } from '@generated/prisma/client'
import { UserUpdateInput } from '@generated/prisma/models'
import { insertUser, readUser, readUserList, readUserWithProfiles, updateUser } from '@repo/user.repo'
import { UserRegistrationData } from '@schema/auth.schema'
import { checkPasswd, hashPasswd } from '@service/passwd.service'
import { generateHex, isEmail, omitDeepKeys, structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'
import { pick } from 'lodash'

export const createUser = async (userData: UserRegistrationData) => {
    logger.debug('service/user', 'Starting register user', userData)
    try {
        if (!userData.username) {
            const generateResult = await generateUsername()
            if (!generateResult.status || !generateResult.data)
                return structuredReturn(false, generateResult.code, generateResult.message)

            userData.username = generateResult.data
        }

        const { email, username, password } = userData

        const passwdCheck = await checkPasswd(password)
        if (!passwdCheck.status) return structuredReturn(false, passwdCheck.code, passwdCheck.message)

        const hashedPasswd = await hashPasswd(password)
        if (!hashedPasswd.status || !hashedPasswd.data)
            return structuredReturn(false, hashedPasswd.code, hashedPasswd.message)

        const result = await insertUser(email, username, hashedPasswd.data)

        if (!result.status || !result.data) return structuredReturn(false, result.code, result.message)

        return structuredReturn(true, 200, 'User register successfully', result.data)
    } catch (err) {
        logger.error('service/user', 'Error register user', err)
        return structuredReturn(false, 500, 'Error register user')
    }
}

export const findUser = async (identifier: 'email' | 'username' | 'id', value: string) => {
    logger.debug('service/user', 'Finding user', { identifier, value })
    if (identifier === 'email' && !isEmail(value).status) return structuredReturn(false, 400, 'Invalid email format')

    try {
        const user = await readUser(identifier, value)
        if (!user.status || !user.data)
            return structuredReturn(false, user.code || 500, user.message || 'Internal error')
        const userData = user.data

        // =================================================================
        // 如果你在Model里面加了新的敏感字段，请在这里补充，以防止泄露
        const sensitive = ['password'] as const satisfies readonly (keyof Prisma.UserModel)[]
        // =================================================================

        const safeUser = omitDeepKeys(userData, sensitive)
        type SafeUserType = Omit<typeof userData, (typeof sensitive)[number]>

        return structuredReturn(true, 200, 'User retrieved successfully', safeUser as SafeUserType)
    } catch (err) {
        logger.error('service/user', 'Error finding user', err)
        return structuredReturn(false, 500, 'Error finding user')
    }
}

export const findUserWithProfiles = async (userId: string, sessionProfileUUID?: string) => {
    logger.debug('service/user', 'Finding user with related profiles', { userId, sessionProfileUUID })

    try {
        const user = await readUserWithProfiles(userId, sessionProfileUUID)
        if (!user.status || !user.data)
            return structuredReturn(false, user.code || 500, user.message || 'Internal error')

        const sensitive = ['password'] as const satisfies readonly (keyof Prisma.UserModel)[]
        const safeUser = omitDeepKeys(user.data, sensitive)

        return structuredReturn(true, 200, 'User with related profiles retrieved successfully', safeUser)
    } catch (err) {
        logger.error('service/user', 'Error finding user with related profiles', err)
        return structuredReturn(false, 500, 'Error finding user with related profiles')
    }
}

//==========================================================================================
// User Service Conditional Finders
//==========================================================================================
type UserKeys = keyof Prisma.UserModel

interface SelectMode {
    select: readonly UserKeys[]
    include?: never
    exclude?: never
}

interface FilterMode {
    select?: never
    include?: readonly UserKeys[]
    exclude?: readonly UserKeys[]
}

type UserConditions = SelectMode | FilterMode

type ComputeUserShape<T extends UserConditions> =
    // 如果传入 select
    T extends { select: readonly (infer K)[] }
        ? Pick<Prisma.UserModel, K & UserKeys>
        : // 如果传入 exclude (include 作为补充条件)
          T extends { exclude: readonly (infer E)[]; include?: readonly (infer I)[] }
          ? // 逻辑：Omit 掉 (Exclude 中存在 且 Include 中不存在的字段)
            Omit<Prisma.UserModel, Exclude<E & UserKeys, I & UserKeys>>
          : // 如果只传了 exclude 没传 include
            T extends { exclude: readonly (infer E)[] }
            ? Omit<Prisma.UserModel, E & UserKeys>
            : // 如果什么都没传，或者只传了 include (include 单独存在通常无意义，除非是为了抵消 exclude，这里默认返回全量)
              Prisma.UserModel

export const findUserConditional = async <T extends UserConditions>(
    identifier: 'email' | 'username' | 'id',
    value: string,
    conditions: T
) => {
    logger.debug('service/user', 'Finding user with conditions', { identifier, value, conditions })
    if (identifier === 'email' && !isEmail(value).status) return structuredReturn(false, 400, 'Invalid email format')

    try {
        const user = await readUser(identifier, value)
        if (!user.status || !user.data)
            return structuredReturn(false, user.code || 500, user.message || 'Internal error')

        const userData = user.data

        if (conditions.select && conditions.select.length > 0) {
            const safeUser = pick(userData, conditions.select as unknown as UserKeys[])
            return structuredReturn(true, 200, 'User retrieved successfully', safeUser as ComputeUserShape<T>)
        }

        const excludeList = (conditions.exclude || []) as UserKeys[]
        const includeList = (conditions.include || []) as UserKeys[]

        const toExclude = excludeList.filter((field) => !includeList.includes(field))

        const safeUser = omitDeepKeys(userData, toExclude)

        return structuredReturn(true, 200, 'User retrieved successfully', safeUser as ComputeUserShape<T>)
    } catch (err) {
        logger.error('service/user', 'Error finding user with conditions', err)
        return structuredReturn(false, 500, 'Error finding user with conditions')
    }
}
// ==========================================================================================

export const findUserPasswd = async (identifier: 'email' | 'username' | 'id', value: string) => {
    logger.debug('service/user', 'Finding user password', { identifier, value })
    if (identifier === 'email' && !isEmail(value).status) return structuredReturn(false, 400, 'Invalid email format')

    try {
        const user = await readUser(identifier, value)
        if (!user.status || !user.data)
            return structuredReturn(false, user.code || 500, user.message || 'Internal error')
        if (!user.data.password) return structuredReturn(false, 404, 'User password not found')

        return structuredReturn(true, 200, 'User password retrieved successfully', user.data.password)
    } catch (err) {
        logger.error('service/user', 'Error finding user password', err)
        return structuredReturn(false, 500, 'Error finding user password')
    }
}

export const findUserList = async (offset: number = 0, limit: number = 10) => {
    logger.debug('service/user', 'Finding user list', { offset, limit })

    try {
        if (limit > 100) return structuredReturn(false, 400, 'Limit cannot exceed 100')
        const userList = await readUserList(offset, limit)
        return userList
    } catch (err) {
        logger.error('service/user', 'Error finding user list', err)
        return structuredReturn(false, 500, 'Error finding user list')
    }
}

export const findUserEmail = async (uId: string) => {
    logger.debug('service/user', 'Finding user email by user ID', { uId })
    try {
        const player = await readUser('id', uId)
        if (!player.status || !player.data)
            return structuredReturn(false, player.code || 500, player.message || 'Internal error')
        const userData = player.data

        if (!userData.email) return structuredReturn(false, 404, 'User email not found')

        return structuredReturn(true, 200, 'User email retrieved successfully', userData.email)
    } catch (err) {
        logger.error('service/player', 'Error finding user email by user ID', err)
        return structuredReturn(false, 500, 'Error finding user email by user ID')
    }
}

export const generateUsername = async () => {
    for (let attempt = 0; attempt < 32; attempt++) {
        const hexGenerateResult = await generateHex(8)
        if (!hexGenerateResult.status || !hexGenerateResult.data)
            return structuredReturn(false, 500, 'Failed to generate username')

        const userName = `${hexGenerateResult.data}`
        const checkIfExist = await readUser('username', userName)

        if (checkIfExist.status && checkIfExist.data) continue

        return structuredReturn(true, 200, 'Username generated successfully', userName)
    }
    return structuredReturn(false, 500, 'Too many collisions generating username')
}

export const updateUserLastLogin = async (userId: string) => {
    logger.debug('service/user', 'Updating user last login', { userId })
    try {
        const updatedUser = await updateUser('id', userId, { lastLoginAt: new Date() })

        if (!updatedUser) return structuredReturn(false, 500, 'Failed to update user last login')

        return structuredReturn(true, 200, 'User last login updated successfully', updatedUser)
    } catch (err) {
        logger.error('service/user', 'Error updating user last login', err)
        return structuredReturn(false, 500, 'Error updating user last login')
    }
}

export const updateUserSettings = async (userId: string, settings: Partial<UserUpdateInput>) => {
    logger.debug('service/user', 'Updating user settings', { userId, settings })

    const allowedFields: (keyof UserUpdateInput)[] = ['email', 'displayName', 'password']

    if (Object.keys(settings).some((key) => !allowedFields.includes(key as keyof UserUpdateInput))) {
        return structuredReturn(false, 400, 'Invalid fields in settings update')
    }

    try {
        const updatedUser = await updateUser('id', userId, settings)

        if (!updatedUser) return structuredReturn(false, 500, 'Failed to update user settings')

        return structuredReturn(true, 200, 'User settings updated successfully', updatedUser)
    } catch (err) {
        logger.error('service/user', 'Error updating user settings', err)
        return structuredReturn(false, 500, 'Error updating user settings')
    }
}

export const isUserEmailRegistered = async (email: string) => {
    logger.debug('service/user', 'Checking if user email is registered', { email })
    if (!isEmail(email).status) return structuredReturn(false, 400, 'Invalid email format')

    try {
        const user = await readUser('email', email)

        if (!user.status && user.code !== 404) return structuredReturn(false, 500, 'Internal error')
        if (!user.data) return structuredReturn(true, 200, 'Email is not registered', { registered: false })

        return structuredReturn(true, 200, 'Email is registered', { registered: true })
    } catch (err) {
        logger.error('service/user', 'Error checking if user email is registered', err)
        return structuredReturn(false, 500, 'Error checking if user email is registered')
    }
}
