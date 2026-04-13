import { isUserRegistrable, updateUser } from '@repo/user.repo'
import { checkPasswd, hashPasswd } from '@service/passwd.service'
import { findUserPasswd } from '@service/user.service'
import { isEmail, randomDelay, structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'
import bcrypt from 'bcrypt'

export const verifyPasswd = async (identifier: 'email' | 'username' | 'id', value: string, passwd: string) => {
    logger.debug('service/passwd', `verifying passwd for ${identifier}`, `qwqawa`)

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

export const updateUserPasswd = async (identifier: 'email' | 'username' | 'id', value: string, newPasswd: string) => {
    logger.debug('service/passwd', 'Updating user password', { identifier, value })

    if (identifier === 'email' && !isEmail(value).status) return structuredReturn(false, 400, 'Invalid email format')

    const checkPasswdResult = await checkPasswd(newPasswd)
    if (!checkPasswdResult.status)
        return structuredReturn(false, checkPasswdResult.code || 500, checkPasswdResult.message || 'Invalid password')

    try {
        const userExistResult = await isUserRegistrable(identifier, value)
        if (!userExistResult.status)
            return structuredReturn(false, userExistResult.code || 500, userExistResult.message || 'Internal error')

        const hashedPasswd = await hashPasswd(newPasswd)
        if (!hashedPasswd.status || !hashedPasswd.data)
            return structuredReturn(false, hashedPasswd.code || 500, hashedPasswd.message || 'Internal error')

        const updateResult = await updateUser(identifier, value, { password: hashedPasswd.data })
        if (!updateResult.status)
            return structuredReturn(false, updateResult.code || 500, updateResult.message || 'Internal Error')

        return structuredReturn(true, 200, 'Password updated successfully')
    } catch (err) {
        logger.error('service/passwd', 'Unable to update user password', err)
        return structuredReturn(false, 500, 'Error to update user password')
    }
}
