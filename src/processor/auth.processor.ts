import { UserStatus } from '@generated/prisma/enums'
import { buildCacheKey } from '@passport-types/cache.type'
import { AuthRegistrationData } from '@schema/auth.schema'
import { AuditService } from '@service/audit.service'
import { verifyPasswd } from '@service/auth.service'
import { isEmailCanSend, sendEmail, sendOTPEmail, verifyOTP } from '@service/mailer.service'
import { PassportGuard } from '@service/passportguard.service'
import { checkPasswd } from '@service/passwd.service'
import { createSession, revokeAllSessionsForUser } from '@service/session.service'
import { editUser, isDataUnique, recordUserLastLogin } from '@service/user.service'
import { createUser, findUser } from '@service/user.service'
import emailTemplates from '@template/mailTemplates'
import { normalizeEmail, omitDeepKeys, structuredReturn, waitMS } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { lockOperation, unlockOperation } from '@util/lock.util'
import { logger } from '@util/logger.util'
import { randomUUID } from 'crypto'

export const processUserRegister = async (rawUserData: AuthRegistrationData, OTP?: string) => {
    const userData: AuthRegistrationData = { ...rawUserData, email: normalizeEmail(rawUserData.email) }
    logger.debug('processor/auth', 'Processing user registration', omitDeepKeys(userData, ['password']))

    const lockKey = buildCacheKey('user.register.lock', { email: userData.email })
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
    const normalizedValue = identifier === 'email' ? normalizeEmail(value) : value
    logger.debug('processor/auth', 'Processing user login', { identifier, value: normalizedValue })

    try {
        const guardDecision = await PassportGuard.evaluateAction('user.login.attempt')
        logger.debug('processor/auth', 'PassportGuard decision for user login attempt', {
            ...guardDecision
        })
        if (!guardDecision.allowed)
            return structuredReturn(false, 429, 'Too many login attempts. Please try again later.')

        const passwdVerifyResult = await verifyPasswd(identifier, normalizedValue, passwd)
        if (!passwdVerifyResult.status || !passwdVerifyResult.data?.compare) {
            AuditService.recordAudit({
                action: 'user.account.login.failed',
                details: {
                    identifier: `${identifier}:${normalizedValue}`,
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

        const findUserResult = await findUser(identifier, normalizedValue)
        if (!findUserResult.status || !findUserResult.data) {
            AuditService.recordAudit({
                action: 'user.account.login.failed',
                details: {
                    identifier: `${identifier}:${normalizedValue}`,
                    errorReason: findUserResult.message || 'User not found'
                }
            })
            return structuredReturn(false, 404, 'User not found')
        }
        const userData = findUserResult.data

        if (userData.status !== UserStatus.active) {
            AuditService.recordAudit({
                action: 'user.account.login.failed',
                details: {
                    identifier: `${identifier}:${normalizedValue}`,
                    errorReason: `Account is ${userData.status}`
                },
                userId: userData.id
            })
            return structuredReturn(false, 403, `Account is ${userData.status}`)
        }

        const sessionResult = await createSession('id', userData.id, true)
        if (!sessionResult.status || !sessionResult.data) {
            AuditService.recordAudit({
                action: 'user.account.login.failed',
                details: {
                    identifier: `${identifier}:${normalizedValue}`,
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

        // 审计信息，用户登录成功
        AuditService.recordAudit({
            action: 'user.account.login.success',
            details: {
                userId: userData.id
            },
            userId: userData.id
        })
        return structuredReturn(true, 200, 'User logged in successfully', sessionResult.data)
    } catch (error) {
        return serviceErrorHandler(error, 'processor/auth', 'Error processing user login')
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

    const normalizedValue = identifier === 'email' ? normalizeEmail(value) : value
    const auditIdentifier = `${identifier}:${normalizedValue}`
    let targetUserId: string | undefined

    const guardDecision = await PassportGuard.evaluateAction('user.findPasswd.attempt')
    if (!guardDecision.allowed) {
        AuditService.recordAudit({
            action: 'user.account.password.reset.failed',
            details: {
                identifier: auditIdentifier,
                errorReason: 'Too many password reset attempts. Please try again later.'
            }
        })
        return structuredReturn(false, 429, 'Too many password reset attempts. Please try again later.')
    }

    try {
        const checkPasswdResult = await checkPasswd(newPasswd)
        if (!checkPasswdResult.status) {
            const errorReason = checkPasswdResult.message || 'Password does not meet complexity requirements'
            AuditService.recordAudit({
                action: 'user.account.password.reset.failed',
                details: { identifier: auditIdentifier, errorReason }
            })
            return structuredReturn(false, checkPasswdResult.code || 400, errorReason)
        }

        // 找到对应用户
        const findUserResult = await findUser(identifier, normalizedValue)
        if (!findUserResult.status) {
            const errorReason = findUserResult.message || 'Failed to find user'
            AuditService.recordAudit({
                action: 'user.account.password.reset.failed',
                details: { identifier: auditIdentifier, errorReason }
            })
            return structuredReturn(false, findUserResult.code || 500, errorReason)
        }
        if (!findUserResult.data) {
            AuditService.recordAudit({
                action: 'user.account.password.reset.failed',
                details: { identifier: auditIdentifier, errorReason: 'User not found' }
            })
            return structuredReturn(false, 404, 'User not found')
        }

        const userData = findUserResult.data
        targetUserId = userData.id
        if (!OTP) {
            const isEmailCanSendResult = await isEmailCanSend(userData.email, 'user.resetPassword.OTP')
            if (!isEmailCanSendResult.status) {
                AuditService.recordAudit({
                    action: 'user.account.password.reset.failed',
                    details: {
                        identifier: auditIdentifier,
                        userId: userData.id,
                        errorReason: isEmailCanSendResult.message || 'Email cannot be sent'
                    },
                    userId: userData.id
                })
                return structuredReturn(false, isEmailCanSendResult.code, isEmailCanSendResult.message)
            }

            const sendResult = await sendOTPEmail(userData.email, 'user.resetPassword.OTP', 10, 6)
            if (!sendResult.status) {
                AuditService.recordAudit({
                    action: 'user.account.password.reset.failed',
                    details: {
                        identifier: auditIdentifier,
                        userId: userData.id,
                        errorReason: sendResult.message || 'Failed to send OTP email'
                    },
                    userId: userData.id
                })
                return structuredReturn(false, sendResult.code, sendResult.message)
            }

            AuditService.recordAudit({
                action: 'user.account.password.reset.otpSent',
                details: { identifier: auditIdentifier, userId: userData.id },
                userId: userData.id
            })

            return structuredReturn(true, 202, 'OTP sent successfully. Please check your email.', { sentOTP: true })
        }

        const verifyResult = await verifyOTP(userData.email, 'user.resetPassword.OTP', OTP)
        if (!verifyResult.status) {
            AuditService.recordAudit({
                action: 'user.account.password.reset.failed',
                details: {
                    identifier: auditIdentifier,
                    userId: userData.id,
                    errorReason: verifyResult.message || 'Invalid or expired OTP'
                },
                userId: userData.id
            })
            return structuredReturn(false, verifyResult.code, verifyResult.message)
        }

        const updateUserPasswd = await editUser(userData.id, { password: newPasswd })
        if (!updateUserPasswd.status || !updateUserPasswd.data) {
            const errorReason = updateUserPasswd.message || 'Failed to update user password'
            AuditService.recordAudit({
                action: 'user.account.password.reset.failed',
                details: { identifier: auditIdentifier, userId: userData.id, errorReason },
                userId: userData.id
            })
            return structuredReturn(false, updateUserPasswd.code || 500, errorReason)
        }

        // 密码已更改，撤销该用户所有已有 Session 和 Introspect，防止旧凭据继续有效
        const revokeResult = await revokeAllSessionsForUser(userData.id)
        if (!revokeResult.status) {
            logger.error('processor/auth', 'Failed to revoke all sessions after password reset', {
                userId: userData.id,
                error: revokeResult.message
            })
            // 即使撤销失败，密码已更改，仍返回成功但记录告警
        }

        AuditService.recordAudit({
            action: 'user.account.password.reset.success',
            details: { userId: userData.id },
            userId: userData.id
        })

        return structuredReturn(true, 200, 'Password reset successfully')
    } catch (error) {
        AuditService.recordAudit({
            action: 'user.account.password.reset.failed',
            details: {
                identifier: auditIdentifier,
                userId: targetUserId,
                errorReason: error instanceof Error ? error.message : 'Unknown error'
            },
            userId: targetUserId
        })
        return serviceErrorHandler(error, 'processor/auth', 'Error processing user find password')
    }
}
