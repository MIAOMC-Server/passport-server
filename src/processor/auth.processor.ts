import { processIntrospectGeneration } from '@processor/introspect.processor'
import { AuthRegistrationData } from '@schema/auth.schema'
import { isProfileAuthorizedThisApp } from '@service/apps.service'
import { AuditService } from '@service/audit.service'
import { verifyPasswd } from '@service/auth.service'
import { isEmailCanSend, sendEmail, sendOTPEmail, verifyOTP } from '@service/mailer.service'
import { PassportGuard } from '@service/passportguard.service'
import { checkPasswd } from '@service/passwd.service'
import { findProfile } from '@service/profile.service'
import { createSession, revokeAllSessionsForUser, SessionData } from '@service/session.service'
import { findTicket, TicketData, updateTicketData } from '@service/ticket.service'
import { editUser, isDataUnique, recordUserLastLogin } from '@service/user.service'
import { createUser, findUser } from '@service/user.service'
import emailTemplates from '@template/mailTemplates'
import { omitDeepKeys, structuredReturn, waitMS } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { lockOperation, unlockOperation } from '@util/lock.util'
import { logger } from '@util/logger.util'
import { randomUUID } from 'crypto'

export const processUserRegister = async (userData: AuthRegistrationData, OTP?: string) => {
    logger.debug('processor/auth', 'Processing user registration', omitDeepKeys(userData, ['password']))

    const lockKey = `user:${userData.email.toLowerCase()}:lock:registering`
    const lockToken = randomUUID()
    const lockResult = await lockOperation(
        lockKey,
        lockToken,
        60,
        'Too many registration attempts for this email. Please try again later.'
    )
    if (!lockResult.status) return lockResult
    try {
        const checkPasswdResult = await checkPasswd(userData.password)
        if (!checkPasswdResult.status)
            return structuredReturn(
                false,
                checkPasswdResult.code || 400,
                checkPasswdResult.message || 'Password does not meet complexity requirements'
            )

        if (!OTP) {
            // 注册前检查邮箱和用户名是否可用
            const isDataUniqueResult = await isDataUnique(userData.email, userData.username)

            if (!isDataUniqueResult.status || !isDataUniqueResult.data)
                return structuredReturn(
                    false,
                    isDataUniqueResult.code || 500,
                    isDataUniqueResult.message || 'Failed to check if user can register'
                )

            if (!isDataUniqueResult.data.isUnique) {
                await waitMS(1000) // 伪装已发送验证码的响应时间，防止暴力枚举邮箱和用户名
                return structuredReturn(
                    false,
                    isDataUniqueResult.code || 400,
                    isDataUniqueResult.message || 'User with this email or username already exists'
                )
            }

            const checkIfCanSendResult = await isEmailCanSend(userData.email, 'user.register.OTP')
            if (!checkIfCanSendResult.status)
                return structuredReturn(false, checkIfCanSendResult.code, checkIfCanSendResult.message)

            const guardDecision = await PassportGuard.evaluateAction('user.sendOTP')
            if (!guardDecision.allowed)
                return structuredReturn(false, 429, 'Too many OTP requests. Please try again later.')

            logger.debug('processor/auth', 'Starting sending OTP for user registration', { email: userData.email })

            const sendResult = await sendOTPEmail(userData.email, 'user.register.OTP', 10, 6)
            if (!sendResult.status) return structuredReturn(false, sendResult.code, sendResult.message)

            return structuredReturn(true, 202, 'OTP sent successfully. Please check your email.', { sentOTP: true })
        }

        const verifyResult = await verifyOTP(userData.email, 'user.register.OTP', OTP)
        if (!verifyResult.status) return structuredReturn(false, verifyResult.code, verifyResult.message)

        // 验证是否在短时间内注册大量账户
        const guardDecision = await PassportGuard.evaluateAction('user.register.attempt')
        if (!guardDecision.allowed)
            return structuredReturn(false, 429, 'Too many registration attempts. Please try again later.')

        const registrationResult = await createUser(userData)
        if (!registrationResult.status || !registrationResult.data) {
            AuditService.recordAudit({
                action: 'user.account.register.failed',
                details: { identifier: userData.email, errorReason: registrationResult.message || 'Unknown error' }
            })

            return structuredReturn(
                false,
                registrationResult.code || 500,
                registrationResult.message || 'Failed to register user'
            )
        }
        logger.info('processor/auth', 'User registered successfully', { userId: registrationResult.data.id })

        const structuredUserData = {
            id: registrationResult.data.id,
            email: registrationResult.data.email,
            username: registrationResult.data.username,
            globalRole: registrationResult.data.globalRole,
            createdAt: registrationResult.data.createdAt,
            updatedAt: registrationResult.data.updatedAt,
            lastLoginAt: registrationResult.data.lastLoginAt
        }

        // 注册成功审计已由 createUser 内部记录，此处不再重复

        const sendWelcome = await sendEmail(
            userData.email,
            '[MIAOMC] 欢迎加入 MIAOMC！',
            emailTemplates.welcomeEmail({ username: registrationResult.data.username })
        )

        if (!sendWelcome.status)
            logger.warn('processor/auth', 'Failed to send welcome email after registration', {
                userId: registrationResult.data.id
            })

        // 生成用户 Session
        const sessionResult = await createSession('id', registrationResult.data.id, true)
        if (!sessionResult.status || !sessionResult.data)
            logger.warn('processor/auth', 'Failed to create session after registration', {
                userId: registrationResult.data.id,
                errorReason: sessionResult.message || 'Unknown error'
            })

        return structuredReturn(true, 201, 'User registered successfully', {
            user: structuredUserData,
            session: sessionResult.data
        })
    } catch (error) {
        AuditService.recordAudit({
            action: 'user.account.register.failed',
            details: {
                identifier: userData.email,
                errorReason: error instanceof Error ? error.message : 'Unknown error'
            }
        })
        return serviceErrorHandler(error, 'processor/auth', 'Error processing user registration')
    } finally {
        await unlockOperation(lockKey, lockToken)
    }
}

export const processUserLogin = async (identifier: 'email' | 'username', value: string, passwd: string) => {
    logger.debug('processor/auth', 'Processing user login', { identifier, value })

    try {
        const guardDecision = await PassportGuard.evaluateAction('user.login.attempt')
        logger.debug('processor/auth', 'PassportGuard decision for user login attempt', {
            ...guardDecision
        })
        if (!guardDecision.allowed)
            return structuredReturn(false, 429, 'Too many login attempts. Please try again later.')

        const passwdVerifyResult = await verifyPasswd(identifier, value, passwd)
        if (!passwdVerifyResult.status || !passwdVerifyResult.data?.compare) {
            AuditService.recordAudit({
                action: 'user.account.login.failed',
                details: {
                    identifier: `${identifier}:${value}`,
                    errorReason: passwdVerifyResult.message || 'Invalid credentials'
                }
            })

            // Passport Guard 计数操作
            void PassportGuard.count('user.login.failed')

            return structuredReturn(
                false,
                passwdVerifyResult.code || 400,
                passwdVerifyResult.message || 'Invalid credentials'
            )
        }

        const findUserResult = await findUser(identifier, value)
        if (!findUserResult.status || !findUserResult.data) {
            AuditService.recordAudit({
                action: 'user.account.login.failed',
                details: {
                    identifier: `${identifier}:${value}`,
                    errorReason: findUserResult.message || 'User not found'
                }
            })
            return structuredReturn(false, 404, 'User not found')
        }
        const userData = findUserResult.data

        if (userData.status !== 'ACTIVE')
            return structuredReturn(
                false,
                403,
                `Your account is currently inactive or banned, please contact admin, current status: ${userData.status}`
            )

        const sessionResult = await createSession('id', userData.id, true)
        if (!sessionResult.status || !sessionResult.data) {
            AuditService.recordAudit({
                action: 'user.account.login.failed',
                details: {
                    identifier: `${identifier}:${value}`,
                    errorReason: sessionResult.message || 'Failed to create session'
                }
            })
            return structuredReturn(
                false,
                sessionResult.code || 500,
                sessionResult.message || 'Failed to create session'
            )
        }

        void recordUserLastLogin(userData.id)
        return structuredReturn(true, 200, 'User logged in successfully', sessionResult.data)
    } catch (error) {
        return serviceErrorHandler(error, 'processor/auth', 'Error processing user login')
    }
}

export const processProfileSelect = async (
    sessionData: SessionData,
    userId: string,
    profileId: string,
    ticket: string
) => {
    logger.debug('processor/auth', 'Processing profile selection', { profileId })

    let appId: string | undefined = undefined
    try {
        const ticketData = await findTicket(ticket)
        if (!ticketData.status || !ticketData.data)
            return structuredReturn(false, ticketData.code || 400, ticketData.message || 'Invalid ticket')

        // 如果 ticket 已经被处理过（已 select），不允许再次 select
        if (ticketData.data.isProcessed)
            return structuredReturn(false, 409, 'This ticket has already been used to select a profile')

        appId = ticketData.data.appId

        const profileData = await findProfile(profileId)
        if (!profileData.status || !profileData.data)
            return structuredReturn(false, profileData.code || 404, profileData.message || 'Profile not found')

        if (profileData.data.userId !== userId) {
            // 攻击行为：尝试选择不属于自己的 Profile
            AuditService.recordSecurityLog({
                action: 'security.dangerouslyRequest.selectProfileThatNotBelongToUser',
                details: {
                    userId,
                    profileId,
                    appId
                }
            })
            PassportGuard.count('user.profile.selectThatNotBelongToUser')
            return structuredReturn(false, 403, 'This profile does not belong to the user')
        }

        // 检查当前 session 是否是 Primary Session，如果不是 Primary Session，则只允许选择当前 session 的 Profile
        if (!sessionData.isPrimary) {
            // 检查数据不一致
            if (!sessionData.currentProfile || !sessionData.currentProfile.profileId) {
                // 审计数据不一致错误
                AuditService.recordAudit({
                    action: 'system.process.error',
                    details: {
                        type: 'dataInconsistency',
                        scope: 'processor/auth.processProfileSelect',
                        errorMessage:
                            'Current session does not have an associated profile, but is not a Primary Session'
                    },
                    userId: sessionData.userId
                })

                return structuredReturn(
                    false,
                    500,
                    'Data inconsistency: current session does not have an associated profile'
                )
            }
            // 检查当前 session 的 Profile 是否与请求的 Profile 相同，如果不同，则拒绝选择
            if (sessionData.currentProfile?.profileId !== profileId)
                return structuredReturn(
                    false,
                    403,
                    'Only current profile can be selected, if you want to select another profile, please elevate current session first'
                )
        }

        // 这里不做 Guard 评估了，毕竟已经登录了，选个配置文件而已，过于严格反而不好
        const isProfileAllowed = await isProfileAuthorizedThisApp(profileId, appId)
        if (!isProfileAllowed.status)
            return structuredReturn(
                false,
                isProfileAllowed.code || 500,
                isProfileAllowed.message || 'Failed to check if profile is authorized for this app'
            )

        if (!isProfileAllowed.data?.authorized)
            return structuredReturn(false, 403, 'This profile is not authorized to use this app', {
                not_authorized: true
            })

        const createIntrospectResult = await processIntrospectGeneration(profileId, appId)
        if (!createIntrospectResult.status || !createIntrospectResult.data)
            return structuredReturn(
                false,
                createIntrospectResult.code || 500,
                createIntrospectResult.message || 'Failed to generate introspect token'
            )

        const itData = createIntrospectResult.data.tokenData
        const it = createIntrospectResult.data.token

        const ticketDataToUpdate = {
            userId: itData.internalData?.userId,
            profileId: itData.profileId,
            appId: itData.appId,
            introspectToken: it,
            allowRedeem: true,
            isProcessed: true
        } as Partial<TicketData>

        // 跟新 Ticket 数据
        const updateTicketResult = await updateTicketData(ticket, ticketDataToUpdate)
        if (!updateTicketResult.status)
            return structuredReturn(
                false,
                updateTicketResult.code || 500,
                updateTicketResult.message || 'Failed to update ticket with introspect token'
            )

        AuditService.recordAudit({
            action: 'client.introspect.generate.success',
            details: {
                profileId: itData.profileId,
                appId: itData.appId,
                introspectToken: it.slice(0, 8) + '....'
            },
            userId: itData.internalData?.userId,
            profileId: itData.internalData?.originalProfileId ?? itData.profileId
        })
        return structuredReturn(true, 200, 'Profile selected successfully', { redirect: ticketData.data.redirectUrl })
    } catch (error) {
        AuditService.recordAudit({
            action: 'client.introspect.generate.failed',
            details: {
                profileId,
                appId: appId || 'unknown',
                errorReason: error instanceof Error ? error.message : 'Unknown error'
            }
        })
        return serviceErrorHandler(error, 'processor/auth', 'Error processing profile selection')
    }
}

export const processUserFindPasswd = async (
    identifier: 'email' | 'username',
    value: string,
    newPasswd: string,
    OTP?: string
) => {
    logger.debug('processor/auth', 'Processing user find password', {
        identifier,
        value: '[REDACTED]'
    })

    const guardDecision = await PassportGuard.evaluateAction('user.findPasswd.attempt')
    if (!guardDecision.allowed)
        return structuredReturn(false, 429, 'Too many password reset attempts. Please try again later.')

    try {
        const checkPasswdResult = await checkPasswd(newPasswd)
        if (!checkPasswdResult.status)
            return structuredReturn(
                false,
                checkPasswdResult.code || 400,
                checkPasswdResult.message || 'Password does not meet complexity requirements'
            )

        // 找到对应用户
        const findUserResult = await findUser(identifier, value)
        if (!findUserResult.status || !findUserResult.data)
            return structuredReturn(false, findUserResult.code || 404, findUserResult.message || 'User not found')

        const userData = findUserResult.data
        if (!OTP) {
            const isEmailCanSendResult = await isEmailCanSend(userData.email, 'user.resetPassword.OTP')
            if (!isEmailCanSendResult.status)
                return structuredReturn(false, isEmailCanSendResult.code, isEmailCanSendResult.message)

            const sendResult = await sendOTPEmail(userData.email, 'user.resetPassword.OTP', 10, 6)
            if (!sendResult.status) return structuredReturn(false, sendResult.code, sendResult.message)

            return structuredReturn(true, 202, 'OTP sent successfully. Please check your email.', { sentOTP: true })
        }

        const verifyResult = await verifyOTP(userData.email, 'user.resetPassword.OTP', OTP)
        if (!verifyResult.status) return structuredReturn(false, verifyResult.code, verifyResult.message)

        const updateUserPasswd = await editUser(userData.id, { password: newPasswd })
        if (!updateUserPasswd.status || !updateUserPasswd.data)
            return structuredReturn(
                false,
                updateUserPasswd.code || 500,
                updateUserPasswd.message || 'Failed to update user password'
            )

        // 密码已更改，撤销该用户所有已有 Session 和 Introspect，防止旧凭据继续有效
        const revokeResult = await revokeAllSessionsForUser(userData.id)
        if (!revokeResult.status) {
            logger.error('processor/auth', 'Failed to revoke all sessions after password reset', {
                userId: userData.id,
                error: revokeResult.message
            })
            // 即使撤销失败，密码已更改，仍返回成功但记录告警
        }

        return structuredReturn(true, 200, 'Password reset successfully')
    } catch (error) {
        return serviceErrorHandler(error, 'processor/auth', 'Error processing user find password')
    }
}
