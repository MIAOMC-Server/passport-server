import { Profile, User } from '@generated/prisma/client'
import { verifyPasswd } from '@service/auth.service'
import { isEmailCanSend, sendOTPEmail, verifyOTP } from '@service/mailer.service'
import { checkPasswd } from '@service/passwd.service'
import { findPrimaryProfileByUser, findProfileListByUser } from '@service/profile.service'
import { SessionData } from '@service/session.service'
import { editUser, findUser, isDataUnique } from '@service/user.service'
import { omitDeepKeys, structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const processReadCurrent = async (sessionData: SessionData) => {
    logger.debug('processor/user', 'Processing read current session data', { userId: sessionData.userId })

    try {
        const userId = sessionData.userId

        let finalData: { isPrimary: boolean } & ({ profiles: Profile[] } | { primaryProfile: Profile })

        // isPrimary 语义：primary session 由登录/注册直接创建，代表用户本人操作，因此返回全部 profiles；
        // 非 primary session（如通过 profileId 从 verifier 生成）仅返回主要 profile，
        // 供前端展示"你应该用哪个 Profile 登录"的安全提示。
        if (sessionData.isPrimary) {
            const myProfiles = await findProfileListByUser(userId)
            if (!myProfiles.status || !myProfiles.data)
                return structuredReturn(
                    false,
                    myProfiles.code || 500,
                    myProfiles.message || 'Failed to fetch user profiles'
                )
            const safeProfiles = omitDeepKeys(myProfiles.data, ['deletedAt'])

            finalData = {
                isPrimary: true,
                profiles: safeProfiles
            }
        } else {
            const findResult = await findPrimaryProfileByUser(userId)
            if (!findResult.status || !findResult.data)
                return structuredReturn(
                    false,
                    findResult.code || 500,
                    findResult.message || 'Failed to fetch primary profile'
                )

            const safeProfile = omitDeepKeys(findResult.data, ['deletedAt'])
            finalData = {
                isPrimary: false,
                primaryProfile: safeProfile
            }
        }

        // 用来验证最终数据结构是否正确，必须包含 isPrimary 字段，且为 boolean 类型
        if ('isPrimary' in finalData && typeof finalData.isPrimary === 'boolean') {
            return structuredReturn(true, 200, 'Current session data fetched successfully', finalData)
        }

        // sessionData 中缺失 isPrimary 字段，数据结构不合法
        return structuredReturn(false, 500, 'Invalid session data: missing isPrimary field')
    } catch (error) {
        return serviceErrorHandler(error, 'processor/user', 'Error processing read current session data')
    }
}

export type ProcessUserUpdatePatch = Partial<Pick<User, 'email' | 'username' | 'password' | 'displayName'>>
export const processUserUpdate = async (
    userId: string,
    patch: ProcessUserUpdatePatch,
    credentials?: { OTP?: string; password?: string }
) => {
    logger.debug('processor/user', 'Processing user update', { userId, patch: omitDeepKeys(patch, ['password']) })

    try {
        const dataToArray = Object.entries(patch).filter(([, v]) => v != null && v !== undefined)
        if (dataToArray.length === 0 || dataToArray.length > 1)
            return structuredReturn(
                false,
                400,
                'Only one field can be updated at a time, and at least one field must be provided'
            )

        if (patch.password) {
            const checkPasswdResult = await checkPasswd(patch.password)
            if (!checkPasswdResult.status)
                return structuredReturn(
                    false,
                    checkPasswdResult.code || 400,
                    checkPasswdResult.message || 'Password does not meet complexity requirements'
                )
        }

        if (patch.email) {
            const checkUniqueResult = await isDataUnique(patch.email)
            if (!checkUniqueResult.status && checkUniqueResult.data?.isUnique === false) {
                return structuredReturn(false, checkUniqueResult.code, checkUniqueResult.message)
            }
        }

        let needCredential = { password: false, OTP: false }
        if (patch.password) needCredential.password = true
        if (patch.email) needCredential.OTP = true

        const findUserResult = await findUser('id', userId)
        if (!findUserResult.status || !findUserResult.data)
            return structuredReturn(false, findUserResult.code || 404, findUserResult.message || 'User not found')
        const userData = findUserResult.data

        if (needCredential.OTP) {
            const userEmail = userData.email

            if (!credentials?.OTP) {
                const checkIfCanSendResult = await isEmailCanSend(userEmail, 'user.changeEmail.OTP')
                if (!checkIfCanSendResult.status)
                    return structuredReturn(false, checkIfCanSendResult.code, checkIfCanSendResult.message)

                const sendResult = await sendOTPEmail(userEmail, 'user.changeEmail.OTP', 10, 6)

                if (!sendResult.status) return structuredReturn(false, sendResult.code, sendResult.message)
                return structuredReturn(true, 200, 'OTP sent successfully. Please check your email.', { sentOTP: true })
            }

            const verifyResult = await verifyOTP(userData.email, 'user.changeEmail.OTP', credentials.OTP)
            if (!verifyResult.status) return structuredReturn(false, verifyResult.code, verifyResult.message)
        }

        if (needCredential.password) {
            if (!credentials?.password)
                return structuredReturn(false, 400, 'Current password is required to change password')

            const verifyPasswdResult = await verifyPasswd('id', userId, credentials.password)
            if (!verifyPasswdResult.status || !verifyPasswdResult.data?.compare)
                return structuredReturn(false, verifyPasswdResult.code || 400, 'Invalid password credential')
        }

        // 此处必然只有一个字段需要更新，所以直接取第一个即可
        const updateResult = await editUser(userId, patch)
        if (!updateResult.status || !updateResult.data)
            return structuredReturn(false, updateResult.code || 500, updateResult.message || 'Failed to update user')

        return structuredReturn(true, 200, 'User updated successfully', { updated: true })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/user', 'Error processing user update')
    }
}
