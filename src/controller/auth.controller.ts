import { processUserFindPasswd, processUserLogin, processUserRegister } from '@processor/auth.processor'
import { processSessionElevation } from '@processor/session.processor'
import {
    AuthElevateSessionRequest,
    AuthFindPasswordRequest,
    AuthLoginRequest,
    AuthLogoutRequest,
    AuthRegistrationRequest
} from '@schema/auth.schema'
import { AuditService } from '@service/audit.service'
import { revokeAllIntrospectsForUser } from '@service/introspect.service'
import { checkPasswd } from '@service/passwd.service'
import { revokeAllSessionsForUser, revokeSession } from '@service/session.service'
import { isEmail, structuredResponse } from '@util/common.util'
import { clearSecureCookie, setSecureCookie, SetSecureCookieConfig } from '@util/cookie.util'
import { controllerErrorHandler } from '@util/errorHandler'
import { appConfig } from '@util/getConfig.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export const registrationHandler = async (
    req: FastifyRequest<{ Body: AuthRegistrationRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/auth', 'User registration handler triggered', { url: req.url, method: req.method })

    const isAllowRegister = appConfig('ALLOW_REGISTER', 'boolean', false)
    if (!isAllowRegister)
        return reply.status(403).send(structuredResponse(false, 403, 'Registration is currently disabled'))

    const { email, password, username } = req.body.data
    const { otp } = req.body

    if (!email || !password)
        return reply.status(400).send(structuredResponse(false, 400, 'Email and password are required'))

    try {
        // 检查用户邮箱是否正确
        const emailCheck = isEmail(email)
        if (!emailCheck.status) return reply.status(400).send(structuredResponse(false, 400, 'Invalid email format'))

        // 实际上 processor 也会处理这个检查，但是此处遵循 failed fast 原则，尽早返回错误信息
        const passwdCheckResult = await checkPasswd(password)
        if (!passwdCheckResult.status)
            return reply
                .status(400)
                .send(structuredResponse(false, 400, passwdCheckResult.message || 'Invalid password'))

        const createResult = await processUserRegister({ email, password, username }, otp)

        if (!createResult.status && [400, 429, 500].includes(createResult.code))
            return reply
                .status(createResult.code || 500)
                .send(
                    structuredResponse(
                        false,
                        createResult.code || 500,
                        createResult.message || 'Invalid registration data'
                    )
                )

        if (!createResult.status || !createResult.data)
            // 故意返回 200 状态码，避免暴露用户是否存在的信息
            return reply.status(202).send(
                structuredResponse(true, 202, 'OTP sent successfully. Please check your email.', {
                    sentOTP: true
                })
            )

        // 如果处理结果包含 sentOTP 字段，说明已经发送了 OTP 邮件，此时直接返回提示信息即可，无需继续设置 session 或返回用户信息
        if ('sentOTP' in createResult.data && createResult.data.sentOTP) {
            return reply.status(202).send(
                structuredResponse(true, 202, 'OTP sent successfully. Please check your email.', {
                    sentOTP: true
                })
            )
        }

        // 如果处理结果包含 session 字段，说明用户已经注册成功并且登录了，此时设置 session cookie
        let sessionData: SetSecureCookieConfig | undefined = undefined
        if ('session' in createResult.data && createResult.data.session)
            sessionData = {
                name: 'passport-session',
                value: createResult.data.session.token
            } satisfies SetSecureCookieConfig
        if (sessionData) setSecureCookie(reply, sessionData)

        // 如果处理结果包含 user 字段，说明用户注册成功，此时返回用户信息
        if ('user' in createResult.data && createResult.data.user) {
            return reply.status(200).send(
                structuredResponse(true, 200, 'User registered successfully', {
                    userId: createResult.data.user.id,
                    username: createResult.data.user.username,
                    email: createResult.data.user.email
                })
            )
        }

        return reply.status(500).send(structuredResponse(false, 500, 'Unexpected result from registration process'))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/auth', 'Error processing user registration', reply)
    }
}

export const loginHandler = async (req: FastifyRequest<{ Body: AuthLoginRequest }>, reply: FastifyReply) => {
    logger.debug('controller/auth', 'Login handler triggered', { url: req.url, method: req.method })

    const { identifier, password } = req.body
    if (!identifier || !password)
        return reply.status(400).send(structuredResponse(false, 400, 'Identifier and password are required'))

    try {
        const isEmailIdentifier = isEmail(identifier).status
        const identifierType = isEmailIdentifier ? 'email' : 'username'

        const loginResult = await processUserLogin(identifierType, identifier, password)

        if (loginResult.code === 429)
            return reply
                .status(429)
                .send(
                    structuredResponse(
                        false,
                        429,
                        loginResult.message || 'Too many login attempts. Please try again later.'
                    )
                )
        if (loginResult.code === 403)
            return reply
                .status(403)
                .send(structuredResponse(false, 403, loginResult.message || 'Account is not active'))
        if (!loginResult.status || !loginResult.data)
            return reply.status(401).send(structuredResponse(false, 401, 'Invalid credentials'))
        const { token, expiredAt } = loginResult.data

        // 设置 session cookie
        const sessionCookieConfig: SetSecureCookieConfig = {
            name: 'passport-session',
            value: token
        }
        setSecureCookie(reply, sessionCookieConfig)

        return reply.status(200).send(
            structuredResponse(true, 200, 'User logged in successfully', {
                expired_at: expiredAt
            })
        )
    } catch (error) {
        return controllerErrorHandler(error, 'controller/auth', 'Error processing user login', reply)
    }
}

export const logoutHandler = async (req: FastifyRequest<{ Body?: AuthLogoutRequest }>, reply: FastifyReply) => {
    logger.debug('controller/auth', 'Logout handler triggered', { url: req.url, method: req.method })

    const { all } = req.body || {}
    const sessionData = req.session?.data

    try {
        if (!req.session || !req.session.data.userId)
            return reply.status(401).send(structuredResponse(false, 401, 'User is not logged in'))

        if (all) {
            // 不允许次要 session 执行全局登出操作
            if (!sessionData?.isPrimary)
                return reply
                    .status(403)
                    .send(structuredResponse(false, 403, 'Only primary sessions can revoke all sessions for a user'))

            const [revokeIntrospectResult, revokeSessionResult] = await Promise.all([
                revokeAllIntrospectsForUser(req.session.data.userId),
                revokeAllSessionsForUser(req.session.data.userId)
            ])

            if (!revokeSessionResult.status || !revokeIntrospectResult.status)
                return reply
                    .status(500)
                    .send(structuredResponse(false, 500, 'Error revoking user sessions and introspect tokens'))
            clearSecureCookie(reply, { name: 'passport-session' })
            AuditService.recordAudit({
                action: 'user.account.logoutAll',
                details: { userId: req.session.data.userId },
                userId: req.session.data.userId
            })
        } else {
            const revokeSessionResult = await revokeSession(req.session.token)
            if (!revokeSessionResult.status)
                return reply.status(500).send(structuredResponse(false, 500, 'Error revoking user session'))
            clearSecureCookie(reply, { name: 'passport-session' })
            AuditService.recordAudit({
                action: 'user.account.logout',
                details: { userId: req.session.data.userId },
                userId: req.session.data.userId
            })
        }

        return reply.status(200).send(structuredResponse(true, 200, 'User logged out successfully', { all }))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/auth', 'Error processing user logout', reply)
    }
}

export const checkIfLoginHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('controller/auth', 'Received check login status request', { url: req.url, method: req.method })

    try {
        const { session } = req
        if (!session || !session.data)
            return reply.status(200).send(structuredResponse(false, 401, 'User is not logged in', { isLogin: false }))

        return reply.status(200).send(structuredResponse(true, 200, 'User is logged in', { isLogin: true }))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/auth', 'Error processing check login status request', reply)
    }
}

export const userFindPasswdHandler = async (
    req: FastifyRequest<{ Body: AuthFindPasswordRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/auth', 'User find password handler triggered', { url: req.url, method: req.method })

    const { identifier, value, new_password, otp } = req.body

    if (!identifier || !value || !new_password)
        return reply.status(400).send(structuredResponse(false, 400, 'Missing required fields'))
    try {
        const processResult = await processUserFindPasswd(identifier, value, new_password, otp)

        // 故意返回 200 状态码，避免暴露用户是否存在的信息
        if (processResult.code === 404)
            return reply.status(200).send(
                structuredResponse(true, 200, 'OTP sent successfully. Please check your email.', {
                    sentOTP: true
                })
            )

        if (!processResult.status)
            return reply
                .status(processResult.code || 500)
                .send(
                    structuredResponse(
                        false,
                        processResult.code || 500,
                        processResult.message || 'Failed to process password reset request'
                    )
                )

        if (processResult.data && 'sentOTP' in processResult.data && processResult.data.sentOTP) {
            return reply.status(202).send(
                structuredResponse(true, 202, 'OTP sent successfully. Please check your email.', {
                    sentOTP: true
                })
            )
        }
        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'User password updated successfully', processResult.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/auth', 'Error processing user find password request', reply)
    }
}

export const authSessionElevationHandler = async (
    req: FastifyRequest<{ Body: AuthElevateSessionRequest }>,
    reply: FastifyReply
) => {
    logger.debug('controller/auth', 'Session elevation handler triggered', { url: req.url, method: req.method })

    const { session } = req
    const { token: sessionToken, data: sessionData } = session!

    const { password } = req.body
    if (!password) return reply.status(400).send(structuredResponse(false, 400, 'Password is required'))

    try {
        const elevateResult = await processSessionElevation({ token: sessionToken, data: sessionData }, password)

        if (!elevateResult.status)
            return reply
                .status(elevateResult.code || 500)
                .send(
                    structuredResponse(
                        false,
                        elevateResult.code || 500,
                        elevateResult.message || 'Failed to elevate session'
                    )
                )

        return reply.status(200).send(structuredResponse(true, 200, 'Session elevated successfully'))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/auth', 'Error processing session elevation request', reply)
    }
}
