import { migrateUserPasswdHash, updateUser } from '@repo/user.repo'
import { checkPasswd, comparePasswd, dummyComparePasswd, hashPasswd } from '@service/passwd.service'
import { findUser, findUserPasswd } from '@service/user.service'
import { randomDelay, structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'

export const verifyPasswd = async (identifier: 'email' | 'username' | 'id', value: string, passwd: string) => {
    logger.debug('service/passwd', `verifying passwd for ${identifier}`, { identifier, value: '[REDACTED]' })

    try {
        await randomDelay()
        const usrPasswd = await findUserPasswd(identifier, value)

        if (!usrPasswd.status) return structuredReturn(false, 500, usrPasswd.message || 'Error to verify user password')

        if (!usrPasswd.data) {
            await dummyComparePasswd(passwd)
            return structuredReturn(false, usrPasswd.code, 'Unable to find user passwd')
        }

        const { userId, password: storedPassword } = usrPasswd.data
        const compareResult = await comparePasswd(passwd, storedPassword)

        if (!compareResult.status) {
            if (compareResult.code === 401) {
                return structuredReturn(false, 401, 'Invalid password')
            }

            return structuredReturn(
                false,
                compareResult.code || 500,
                compareResult.message || 'Error to verify user password'
            )
        }

        if (compareResult.data?.needUpdate && compareResult.data.newHash) {
            try {
                const migrateResult = await migrateUserPasswdHash(userId, storedPassword, compareResult.data.newHash)
                if (!migrateResult.status) {
                    logger.warn('service/auth', 'Failed to persist migrated argon2id password hash', {
                        userId,
                        message: migrateResult.message
                    })
                } else if (migrateResult.data?.updated) {
                    logger.info('service/auth', 'Migrated user password hash to latest argon2id parameters', {
                        userId,
                        from: compareResult.data.hashMethod
                    })
                } else {
                    logger.info('service/auth', 'Skipped password hash migration due to concurrent password update', {
                        userId
                    })
                }
            } catch (migrateErr) {
                logger.warn('service/auth', 'Error persisting migrated argon2id password hash', {
                    userId,
                    error: migrateErr
                })
            }
        }

        return structuredReturn(true, 200, 'Password is valid', { compare: Boolean(compareResult.data?.isMatch) })
    } catch (err) {
        logger.error('service/passwd', 'Unable to verify user passwd', err)
        return structuredReturn(false, 500, 'Error to verify user password')
    }
}

export const updateUserPasswd = async (userId: string, newPasswd: string) => {
    logger.debug('service/passwd', 'Updating user password', { userId })

    const checkPasswdResult = await checkPasswd(newPasswd)
    if (!checkPasswdResult.status)
        return structuredReturn(false, checkPasswdResult.code || 500, checkPasswdResult.message || 'Invalid password')

    try {
        const userExistResult = await findUser('id', userId)
        if (!userExistResult.status || !userExistResult.data)
            return structuredReturn(false, userExistResult.code || 500, userExistResult.message || 'Internal error')

        const hashedPasswd = await hashPasswd(newPasswd)
        if (!hashedPasswd.status || !hashedPasswd.data)
            return structuredReturn(false, hashedPasswd.code || 500, hashedPasswd.message || 'Internal error')

        const updateResult = await updateUser(userId, { password: hashedPasswd.data })
        if (!updateResult.status)
            return structuredReturn(false, updateResult.code || 500, updateResult.message || 'Internal Error')

        return structuredReturn(true, 200, 'Password updated successfully')
    } catch (err) {
        logger.error('service/passwd', 'Unable to update user password', err)
        return structuredReturn(false, 500, 'Error to update user password')
    }
}
