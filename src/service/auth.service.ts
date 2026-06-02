import { updateUser } from '@repo/user.repo'
import { checkPasswd, hashPasswd } from '@service/passwd.service'
import { findUser, findUserPasswd } from '@service/user.service'
import { randomDelay, structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'
import bcrypt from 'bcrypt'

export const verifyPasswd = async (identifier: 'email' | 'username' | 'id', value: string, passwd: string) => {
    logger.debug('service/passwd', `verifying passwd for ${identifier}`, { identifier, value: '[REDACTED]' })

    try {
        await randomDelay()
        const usrPasswd = await findUserPasswd(identifier, value)

        if (!usrPasswd.status) return structuredReturn(false, 500, usrPasswd.message || 'Error to verify user password')

        if (!usrPasswd.data) {
            await bcrypt.compare(passwd, '$2b$12$VlQhKi8v4z0LNMwpRz0/lO/3aX9qLmN5yYfP7eTcXhGjK3sDp8Wu')
            return structuredReturn(false, usrPasswd.code, 'Unable to find user passwd')
        }

        const compareResult = await bcrypt.compare(passwd, usrPasswd.data)
        if (!compareResult) {
            return structuredReturn(false, 401, 'Invalid password')
        }
        return structuredReturn(true, 200, 'Password is valid', { compare: compareResult })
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
