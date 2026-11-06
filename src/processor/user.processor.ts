import { Player } from '@generated/prisma/browser'
import { Profile, User } from '@generated/prisma/client'
import { findProfileAuthorizedList, revokeAppAuthorization } from '@service/apps.service'
import { AuditService } from '@service/audit.service'
import { verifyPasswd } from '@service/auth.service'
import { isEmailCanSend, sendOTPEmail, verifyOTP } from '@service/mailer.service'
import { PassportGuard } from '@service/passportguard.service'
import { checkPasswd } from '@service/passwd.service'
import { findProfile, findProfileListByUser, findProfileWithPlayer } from '@service/profile.service'
import { revokeAllSessionsForUser, SessionData } from '@service/session.service'
import { editUser, findUser, isDataUnique } from '@service/user.service'
import { omitDeepKeys, structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const processReadCurrent = async (sessionData: SessionData) => {
    logger.debug('processor/user', 'Processing read current session data', { userId: sessionData.userId })

    try {
        const userId = sessionData.userId
        const findUserResult = await findUser('id', userId)
        if (!findUserResult.status || !findUserResult.data)
            return structuredReturn(false, findUserResult.code || 404, findUserResult.message || 'User not found')

        const userData = findUserResult.data

        type CurrentSessionData = SessionData['currentProfile']

        type DisplayUserData = Pick<
            User,
            | 'id'
            | 'status'
            | 'statusReason'
            | 'email'
            | 'username'
            | 'displayName'
            | 'lastLoginAt'
            | 'createdAt'
            | 'globalRole'
        >

        const displayUserData: DisplayUserData = {
            id: userData.id,
            status: userData.status,
            statusReason: userData.statusReason,
            globalRole: userData.globalRole,
            email: userData.email,
            username: userData.username,
            displayName: userData.displayName,
            lastLoginAt: userData.lastLoginAt,
            createdAt: userData.createdAt
        }

        type FinalData = {
            isPrimary: boolean
            profiles: (Profile & { player?: Player | null })[]
            user: DisplayUserData
            session: CurrentSessionData | null
        }

        let finalData: FinalData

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
                user: displayUserData,
                profiles: safeProfiles,
                session: sessionData.currentProfile ? (sessionData.currentProfile as CurrentSessionData) : null
            }
        } else {
            let currentProfile: FinalData['profiles'] = []

            if (sessionData.currentProfile && sessionData.currentProfile.profileId) {
                const findResult = await findProfileWithPlayer(sessionData.currentProfile.profileId)
                if (!findResult.status || !findResult.data)
                    return structuredReturn(
                        false,
                        findResult.code || 500,
                        findResult.message || 'Failed to fetch current profile'
                    )

                const safeProfile = omitDeepKeys(findResult.data, ['deletedAt'])
                currentProfile = [safeProfile]
            }

            finalData = {
                isPrimary: false,
                user: displayUserData,
                profiles: currentProfile,
                session: sessionData.currentProfile ? (sessionData.currentProfile as CurrentSessionData) : null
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
            if (!checkUniqueResult.status || checkUniqueResult.data?.isUnique === false) {
                return structuredReturn(false, checkUniqueResult.code, checkUniqueResult.message)
            }
        }

        const findUserResult = await findUser('id', userId)
        if (!findUserResult.status || !findUserResult.data)
            return structuredReturn(false, findUserResult.code || 404, findUserResult.message || 'User not found')

        // 修改邮箱流程：验证密码 -> 发送OTP到新邮箱 -> 验证OTP -> 修改成功
        if (patch.email) {
            // Step 1: 验证当前密码
            if (!credentials?.password)
                return structuredReturn(false, 400, 'Current password is required to change email')

            const verifyPasswdResult = await verifyPasswd('id', userId, credentials.password)
            if (!verifyPasswdResult.status || !verifyPasswdResult.data?.compare) {
                PassportGuard.count('user.login.failed')
                return structuredReturn(false, verifyPasswdResult.code || 400, 'Invalid password credential')
            }

            // Step 2: 如果没有OTP，发送OTP到新邮箱
            if (!credentials?.OTP) {
                const checkIfCanSendResult = await isEmailCanSend(patch.email, 'user.changeEmail.OTP')
                if (!checkIfCanSendResult.status)
                    return structuredReturn(false, checkIfCanSendResult.code, checkIfCanSendResult.message)

                const sendResult = await sendOTPEmail(patch.email, 'user.changeEmail.OTP', 10, 6)
                if (!sendResult.status) return structuredReturn(false, sendResult.code, sendResult.message)
                return structuredReturn(true, 202, 'OTP sent successfully. Please check your new email.', {
                    sentOTP: true
                })
            }

            // Step 3: 验证OTP（验证发送到新邮箱的OTP）
            const verifyResult = await verifyOTP(patch.email, 'user.changeEmail.OTP', credentials.OTP)
            if (!verifyResult.status) return structuredReturn(false, verifyResult.code, verifyResult.message)
        }

        // 修改密码流程：验证当前密码 -> 修改密码
        if (patch.password) {
            if (!credentials?.password)
                return structuredReturn(false, 400, 'Current password is required to change password')

            const verifyPasswdResult = await verifyPasswd('id', userId, credentials.password)
            if (!verifyPasswdResult.status || !verifyPasswdResult.data?.compare)
                return structuredReturn(false, verifyPasswdResult.code || 400, 'Invalid password credential')
        }

        // 验证原来的值是否和新值相同，如果相同则不执行修改，直接返回成功，避免不必要的数据库操作和会话撤销
        const currentUser = findUserResult.data
        const patchEntries = Object.entries(patch).filter(([, v]) => v != null && v !== undefined)
        if (patchEntries.length === 1) {
            const [key, newValue] = patchEntries[0]
            if (key !== 'password' && currentUser[key as keyof typeof currentUser] === newValue) {
                return structuredReturn(true, 200, 'No changes detected', { updated: false })
            }
        }

        // 此处必然只有一个字段需要更新，所以直接取第一个即可
        const updateResult = await editUser(userId, patch)
        if (!updateResult.status || !updateResult.data)
            return structuredReturn(false, updateResult.code || 500, updateResult.message || 'Failed to update user')

        // 如果修改了密码或邮箱，撤销所有会话，要求重新登录
        if (patch.password || patch.email) {
            const revokeResult = await revokeAllSessionsForUser(userId)
            if (!revokeResult.status) {
                logger.error('processor/user', 'Failed to revoke all sessions after user update', {
                    userId,
                    error: revokeResult.message
                })
            }
        }

        return structuredReturn(true, 200, 'User updated successfully', { updated: true })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/user', 'Error processing user update')
    }
}

export interface AuthorizedAppInfo {
    id: string
    name: string
    description: string | null
    appIcon: string | null
    appUrl: string | null
    authorizedAt: Date
}

export interface ProfileSubjectAuthorizations {
    subjectType: 'profile'
    subjectId: string
    profile: {
        id: string
        status: Profile['status']
        playerName?: string
        playerRole?: Player['role']
        isPrimary: boolean
    }
    authorizedApps: AuthorizedAppInfo[]
}

export const processReadUserAuthorizations = async (userId: string) => {
    logger.debug('processor/user', 'Start processing read user authorizations')

    try {
        // 先获取 用户的 Profile
        const listResult = await findProfileListByUser(userId)
        if (!listResult.status || !listResult.data)
            return structuredReturn(false, listResult.code, listResult.message, [])

        if (listResult.data.length === 0) return structuredReturn(true, 200, 'No profile found', [])
        const profiles = listResult.data

        // 获取 ProfileId Array
        const profileId = []
        for (const profile of profiles) {
            profileId.push(profile.id)
        }

        // 批量查询
        const findResult = await findProfileAuthorizedList(true, profileId)
        if (!findResult.status || !findResult.data)
            return structuredReturn(false, 500, 'Failed to get profile authorized app list')

        // 生成 Map
        const profileAppsMap: Record<string, AuthorizedAppInfo[]> = {}
        for (const record of findResult.data) {
            const list = (profileAppsMap[record.profileId] ??= [])
            list.push({ ...record.app, authorizedAt: record.createdAt })
        }

        const finalData: ProfileSubjectAuthorizations[] = []
        for (const profile of profiles) {
            const finalProfileAuthorizedList: ProfileSubjectAuthorizations = {
                subjectType: 'profile',
                subjectId: profile.id,
                profile: {
                    id: profile.id,
                    status: profile.status,
                    playerName: profile.player?.playerName,
                    playerRole: profile.player?.role,
                    isPrimary: profile.isPrimary
                },
                authorizedApps: profileAppsMap[profile.id] || []
            }

            finalData.push(finalProfileAuthorizedList)
        }

        return structuredReturn(true, 200, 'Successfully fetched records', finalData)
    } catch (error) {
        return serviceErrorHandler(error, 'processor/user', 'Error processing read user authorizations')
    }
}

export const processUserRevokeAuthorizedApp = async (
    subjectType: 'profile' | 'user',
    subjectId: string,
    appId: string,
    sessionData: SessionData
) => {
    logger.debug('processor/user', 'Starting revoke user authorization', { subjectId, subjectType, appId })

    // 检查 Session 类型是否为 Primary
    if (!sessionData.isPrimary)
        return structuredReturn(false, 403, 'Only primary session can do this, please elevate session first')

    // 用户 ProfileRevoke 函数
    const revokeProfileAuthorization = async (userId: string, profileId: string, appId: string) => {
        // 检查归属是否一致
        const profileFindResult = await findProfile(profileId)
        const resultCode = profileFindResult.code === 200 ? 500 : profileFindResult.code
        if (!profileFindResult.status || !profileFindResult.data)
            return structuredReturn(false, resultCode, profileFindResult.message)

        if (profileFindResult.data.userId !== userId) {
            // 攻击行为，必须审计
            PassportGuard.count('user.profile.revokeAuthThatNotBelongToUser')
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.revokeProfileAuthThatNotBelongToUser',
                details: {
                    userId,
                    profileId,
                    appId
                }
            })
            return structuredReturn(false, 403, 'You can only revoke profile that belong to your account')
        }

        const revokeResult = await revokeAppAuthorization('profile', profileId, appId)
        if (!revokeResult.status)
            return structuredReturn(
                false,
                revokeResult.code || 500,
                revokeResult.message || 'Failed to revoke your authorizations at this time, please try again later'
            )

        // 审计操作
        AuditService.recordAudit({
            action: 'user.profile.oauth.app.revokeAuthorize',
            details: { profileId, appId }
        })

        return structuredReturn(true, 200, 'Successfully revoked your authorization')
    }

    // 用户授权 Revoke 函数
    const revokeUserAuthorization = async (userId: string, subjectUserId: string, appId: string) => {
        if (userId !== subjectUserId) {
            PassportGuard.count('user.revokeOtherUserAuth')
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.revokeOtherUserAuth',
                details: {
                    userId,
                    targetUserId: subjectUserId,
                    appId
                }
            })
            return structuredReturn(false, 403, 'You can only revoke your own authorization')
        }
        const revokeResult = await revokeAppAuthorization('user', subjectUserId, appId)
        if (!revokeResult.status)
            return structuredReturn(
                false,
                revokeResult.code || 500,
                revokeResult.message || 'Failed to revoke your authorizations at this time, please try again later'
            )

        // 审计操作
        AuditService.recordAudit({
            action: 'user.oauth.app.revokeAuthorize',
            details: { appId }
        })
        return structuredReturn(true, 200, 'Successfully revoked your authorization')
    }

    try {
        switch (subjectType) {
            case 'profile':
                return await revokeProfileAuthorization(sessionData.userId, subjectId, appId)
            case 'user':
                return await revokeUserAuthorization(sessionData.userId, subjectId, appId)
        }
    } catch (error) {
        return serviceErrorHandler(error, 'processor/user', 'Error processing revoke user authorization')
    }
}
