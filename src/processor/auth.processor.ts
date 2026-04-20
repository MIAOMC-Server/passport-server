import { User } from '@generated/prisma/client'
import { processSessionGeneration } from '@processor/session.processor'
import { UserRegistrationData } from '@schema/auth.schema'
import { updateUserPasswd, verifyPasswd } from '@service/auth.service'
import { sendEmail, sendNotificationEmail, sendOTPEmail, verifyOTP } from '@service/mailer.service'
import { checkPasswd } from '@service/passwd.service'
import { findPlayer } from '@service/player.service'
import { SessionData, updateSession } from '@service/session.service'
import { findTicket, updateTicketData } from '@service/ticket.service'
import {
    createUser,
    findUser,
    findUserEmail,
    findUserWithProfiles,
    generateUsername,
    updateUserSettings
} from '@service/user.service'
import emailTemplates from '@template/mailTemplates'
import { objectToSnakeCase, omitDeepKeys, structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'
import { getPlayerAvatarUrl } from '@util/mcavatar.util'

//==========================================================================================
// Auth Service Processors
//==========================================================================================

export const processUserRegister = async (userData: UserRegistrationData, OTP: string | null = null) => {
    logger.debug('processor/auth', 'Processing user registration', {
        userData: omitDeepKeys(userData, ['password']),
        OTP: OTP ? 'provided' : 'not provided'
    })

    const checkPasswdResult = await checkPasswd(userData.password)
    if (!checkPasswdResult.status)
        return structuredReturn(false, checkPasswdResult.code || 500, checkPasswdResult.message || 'Invalid password')

    try {
        if (!OTP) {
            logger.debug('service/auth', 'Starting generate OTP')

            const sendResult = await sendOTPEmail(userData.email, 'registration', 10, 4)
            if (!sendResult.status)
                return structuredReturn(false, sendResult.code || 500, sendResult.message || 'Internal error')

            return structuredReturn(true, 200, 'Send code successfully')
        }

        if (!userData.username) {
            const generateResult = await generateUsername()
            if (!generateResult.status || !generateResult.data)
                return structuredReturn(false, generateResult.code || 500, generateResult.message || 'Internal error')

            userData.username = generateResult.data
        }

        const checkOTP = await verifyOTP(userData.email, 'registration', OTP)
        if (!checkOTP.status)
            return structuredReturn(false, checkOTP.code || 500, checkOTP.message || 'OTP verification failed')

        const registerResult = await createUser(userData)
        if (!registerResult.status)
            return structuredReturn(false, registerResult.code || 500, registerResult.message || 'Internal error')

        const sendWelcome = await sendEmail(
            userData.email,
            `[MIAOMC] 欢迎 ${userData.username} 加入MIAOMC！`,
            emailTemplates.welcomeEmail({ username: userData.username }),
            true
        )
        if (!sendWelcome.status) logger.warn('service/auth', 'Failed to send welcome email', sendWelcome)

        const regResult = omitDeepKeys(registerResult.data, ['password'])

        return structuredReturn(true, 200, 'User registered successfully', regResult)
    } catch (err) {
        logger.error('service/auth', 'Error processing user registration', err)
        return structuredReturn(false, 500, 'Error processing user registration')
    }
}

export const processUserLogin = async (identifier: 'email' | 'username', value: string, passwd: string) => {
    logger.debug('processor/auth', `Processing user login for ${identifier}`, { value })

    try {
        const verifyResult = await verifyPasswd(identifier, value, passwd)
        if (!verifyResult.status)
            return structuredReturn(false, verifyResult.code || 500, verifyResult.message || 'Internal error')

        const SessionTokenData = await processSessionGeneration(identifier, value)
        if (!SessionTokenData.status || !SessionTokenData.data)
            return structuredReturn(
                false,
                SessionTokenData.code || 500,
                SessionTokenData.message || 'Error generating session token'
            )

        const userInformation = await findUser(identifier, value)
        if (!userInformation.status || !userInformation.data)
            return structuredReturn(
                false,
                userInformation.code || 500,
                userInformation.message || 'Error retrieving user information'
            )
        const userData = userInformation.data
        const structuredData = {
            user: {
                uid: userData.id,
                username: userData.username,
                email: userData.email,
                created_at: userData.createdAt,
                last_login: userData.lastLoginAt
            },
            session: {
                ...SessionTokenData.data
            }
        }

        return structuredReturn(true, 200, 'Login successfully', structuredData)
    } catch (err) {
        logger.error('service/auth', 'Error processing user login', err)
        return structuredReturn(false, 500, 'Error processing user login')
    }
}

export const processProfileSelect = async (profileId: string, ticket: string, session: string) => {
    logger.debug('processor/bind', 'Processing profile select', { profileId, ticket })
    if (!profileId || !ticket) return structuredReturn(false, 400, 'Invalid arguments')
    try {
        const ticketDataResult = await findTicket(ticket)
        if (!ticketDataResult.status || !ticketDataResult.data)
            return structuredReturn(false, ticketDataResult.code, ticketDataResult.message)

        const profileDataResult = await findPlayer('uuid', profileId)
        if (!profileDataResult.status || !profileDataResult.data)
            return structuredReturn(false, profileDataResult.code, profileDataResult.message)

        // 检查 profile 是否属于 ticket 所属用户
        if (ticketDataResult.data.user_id !== profileDataResult.data.userId)
            return structuredReturn(false, 403, 'Profile does not belong to ticket user')

        const structuredProfile = {
            profile_uuid: profileDataResult.data.uuid,
            profile_name: profileDataResult.data.playerName,
            profile_scope: [],
            is_primary: profileDataResult.data.isPrimary
        }
        const sessionUpdateResult = await updateSession(session, { profile: structuredProfile })
        if (!sessionUpdateResult.status)
            return structuredReturn(false, sessionUpdateResult.code, sessionUpdateResult.message)

        const updateResult = await updateTicketData(ticket, { profile_id: profileId })
        if (!updateResult.status) return structuredReturn(false, updateResult.code, updateResult.message)

        return structuredReturn(true, 200, 'Profile selected successfully')
    } catch (error) {
        logger.error('processor/bind', 'Error processing profile select', error)
        return structuredReturn(false, 500, 'Error processing profile select')
    }
}

export const processReadCurrent = async (session: SessionData) => {
    logger.debug('processor/auth', 'Processing read current user', { session })
    try {
        const excluded: (keyof User)[] = ['updatedAt', 'deletedAt']
        const userId = session.user_id
        const sessionProfileUUID = session.profile?.profile_uuid

        // 1. 一次查询用户 + 相关 profile（primary + session profile）
        const readResult = await findUserWithProfiles(userId, sessionProfileUUID)
        if (!readResult.status || !readResult.data)
            return structuredReturn(
                false,
                readResult.code || 500,
                readResult.message || 'Error retrieving user information'
            )

        const { players = [], ...userInfo } = readResult.data as { players?: Array<Record<string, unknown>> }
        const safeUserData = omitDeepKeys(userInfo, excluded)

        const safeProfiles = players.map((profile) => {
            const sanitizedProfile = omitDeepKeys(profile, ['updatedAt', 'deletedAt']) as Record<string, unknown> & {
                uuid?: string
                isPrimary?: boolean
            }

            return {
                ...sanitizedProfile,
                avatar:
                    typeof sanitizedProfile.uuid === 'string'
                        ? getPlayerAvatarUrl(sanitizedProfile.uuid as string)
                        : null
            }
        })
        const primaryProfile = safeProfiles.find((profile) => profile.isPrimary)

        if (!primaryProfile) {
            logger.warn('processor/auth', `Primary profile not found for user ${userId}`)
        }

        // 2. 组装 session.profile
        let sessionData = {
            is_primary: session.is_primary,
            profile: {}
        }

        if (sessionProfileUUID) {
            const selectedProfile = safeProfiles.find((profile) => profile.uuid === sessionProfileUUID)
            if (selectedProfile) {
                sessionData.profile = selectedProfile
            } else {
                logger.warn('processor/auth', `Session profile ${sessionProfileUUID} not found for user ${userId}`)
            }
        }

        // 3. 构造最终返回的数据结构
        const finalData = {
            ...safeUserData,
            session: sessionData,
            primary_profile: primaryProfile || null
        }

        const toSnakeCase = objectToSnakeCase(finalData)

        return structuredReturn(true, 200, 'Current user information retrieved successfully', toSnakeCase)
    } catch (error) {
        logger.error('processor/auth', 'Error processing read current user', error)
        return structuredReturn(false, 500, 'Error processing read current user')
    }
}

export const processUserEmailChange = async (userId: string, newEmail: string, OTP?: string) => {
    logger.debug('processor/auth', 'Processing user email change', { userId, newEmail })

    try {
        if (!OTP) {
            const sendResult = await sendOTPEmail(newEmail, 'email_change', 10, 4)
            if (!sendResult.status)
                return structuredReturn(false, sendResult.code || 500, sendResult.message || 'Error sending OTP email')
            return structuredReturn(true, 200, 'OTP sent successfully', { OTP: 'sent' })
        }

        const checkOTPResult = await verifyOTP(newEmail, 'email_change', OTP)
        if (!checkOTPResult.status)
            return structuredReturn(false, checkOTPResult.code || 500, checkOTPResult.message || 'Invalid OTP')

        const findUserEmailResult = await findUserEmail(userId)
        if (!findUserEmailResult.status || !findUserEmailResult.data) {
            logger.warn('processor/auth', 'Failed to find user email for notification', { userId })
        } else {
            const notificationResult = await sendNotificationEmail(findUserEmailResult.data, 'email_changed')
            if (!notificationResult.status)
                logger.warn('processor/auth', 'Failed to send email change notification email', notificationResult)
        }

        const updateResult = await updateUserSettings(userId, { email: newEmail })
        if (!updateResult.status)
            return structuredReturn(false, updateResult.code || 500, updateResult.message || 'Error updating email')

        return structuredReturn(true, 200, 'Email updated successfully')
    } catch (error) {
        logger.error('processor/auth', 'Error processing user email change', error)
        return structuredReturn(false, 500, 'Error processing user email change')
    }
}

export const processUserUpdate = async (
    userId: string,
    updateData: Partial<{ email: string; password: string; display_name: string }>,
    credentials?: Partial<{ OTP: string; password: string }>
) => {
    logger.debug('processor/auth', 'Processing user update', {
        userId,
        updateData: omitDeepKeys(updateData, ['password'])
    })

    if (Object.keys(updateData).length === 0) return structuredReturn(false, 400, 'No data provided for update')

    try {
        const fieldsToUpdate = [
            typeof updateData.password === 'string' ? 'password' : null,
            typeof updateData.email === 'string' ? 'email' : null,
            typeof updateData.display_name === 'string' ? 'displayName' : null
        ].filter((field): field is 'password' | 'email' | 'displayName' => field !== null)

        if (fieldsToUpdate.length === 0) {
            return structuredReturn(false, 400, 'No valid fields to update')
        }

        if (fieldsToUpdate.length > 1) {
            return structuredReturn(false, 400, 'Only one field can be updated at a time')
        }

        const fieldThatNeedsPassword = ['email', 'password']
        const isUpdateNeedCurrentPasswd = fieldsToUpdate.some((field) => fieldThatNeedsPassword.includes(field))

        if (isUpdateNeedCurrentPasswd) {
            if (!credentials?.password)
                return structuredReturn(false, 400, 'Current password is required to update email or password')

            const verifyPasswdResult = await verifyPasswd('id', userId, credentials.password)
            if (!verifyPasswdResult.status || !verifyPasswdResult.data?.compare)
                return structuredReturn(false, 400, 'Invalid current password')
        }

        if (updateData.password) {
            const checkPasswdResult = await checkPasswd(updateData.password)
            if (!checkPasswdResult.status)
                return structuredReturn(
                    false,
                    checkPasswdResult.code || 500,
                    checkPasswdResult.message || 'Invalid password'
                )

            const userPasswdUpdateResult = await updateUserPasswd('id', userId, updateData.password)
            if (!userPasswdUpdateResult.status)
                return structuredReturn(
                    false,
                    userPasswdUpdateResult.code || 500,
                    userPasswdUpdateResult.message || 'Error updating password'
                )
        }

        if (updateData.email) {
            const processResult = await processUserEmailChange(userId, updateData.email, credentials?.OTP)
            if (!processResult.status)
                return structuredReturn(
                    false,
                    processResult.code || 500,
                    processResult.message || 'Error updating email'
                )
            if (processResult.data?.OTP === 'sent') return processResult
        }

        if (updateData.display_name) {
            const userDisplayNameUpdateResult = await updateUserSettings(userId, {
                displayName: updateData.display_name
            })
            if (!userDisplayNameUpdateResult.status)
                return structuredReturn(
                    false,
                    userDisplayNameUpdateResult.code || 500,
                    userDisplayNameUpdateResult.message || 'Error updating display name'
                )
        }

        return structuredReturn(true, 200, 'User updated successfully')
    } catch (error) {
        logger.error('processor/auth', 'Error processing user update', error)
        return structuredReturn(false, 500, 'Error processing user update')
    }
}
