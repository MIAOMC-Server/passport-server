import { processReadCurrent, processUserLogin, processUserRegister, processUserUpdate } from '@processor/auth.processor'
import { processProfileSelect } from '@processor/auth.processor'
import { ProfileSelectRequest, UserLogin, UserLogout, UserRegistration, UserSettings } from '@schema/auth.schema'
import { AuditService } from '@service/audit.service'
import { checkPasswd } from '@service/passwd.service'
import { findPlayerByUser } from '@service/player.service'
import { revokeAllSession, revokeSessionToken } from '@service/session.service'
import { findTicket } from '@service/ticket.service'
import { isUserEmailRegistered, updateUserLastLogin } from '@service/user.service'
import { isEmail, objectToSnakeCase, structuredResponse } from '@util/common.util'
import { setSecureCookie, SetSecureCookieConfig } from '@util/cookie.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export const registrationRequestsHandler = async (
    req: FastifyRequest<{ Body: UserRegistration }>,
    reply: FastifyReply
) => {
    logger.debug('controller/auth', 'Received user registration request')
    try {
        const emailExistsCheck = await isUserEmailRegistered(req.body.data.email)

        if (!emailExistsCheck.status || emailExistsCheck.data?.registered) {
            logger.debug('controller/auth', 'Registration suppressed for existing/unknown email')
            await AuditService.recordAudit({
                action: 'user_registration_failed',
                details: { email: req.body.data.email },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown'
            })
            // 为了安全考虑，不暴露邮箱已注册的事实，直接返回注册成功的消息
            return reply.status(200).send(structuredResponse(true, 200, 'message.auth.registration.initiated'))
        }

        const { username, email, password } = req.body.data
        if (!email || !password)
            return reply.status(400).send(structuredResponse(false, 400, 'message.auth.registration.missing_fields'))

        if (!(await checkPasswd(password)).status)
            return reply.status(400).send(structuredResponse(false, 400, 'message.auth.registration.invalid_password'))

        if (!req.body.OTP) {
            const result = await processUserRegister(req.body.data)
            if (!result.status)
                return reply
                    .status(400)
                    .send(structuredResponse(false, 400, result.message || 'message.auth.registration.failed'))

            await AuditService.recordAudit({
                action: 'user_registration_initiated',
                details: { username, email },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown'
            })
            return reply.status(200).send(structuredResponse(true, 200, 'message.auth.registration.initiated'))
        }

        const result = await processUserRegister(req.body.data, req.body.OTP)
        if (!result.status || !result.data)
            return reply
                .status(400)
                .send(
                    structuredResponse(
                        false,
                        400,
                        result.message || 'message.auth.registration.otp_verification_failed'
                    )
                )

        await AuditService.recordAudit({
            action: 'user_registration_successful',
            details: { username, email },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'] || 'unknown'
        })

        return reply.status(200).send(structuredResponse(true, 200, 'message.auth.registration.success'))
    } catch (error) {
        logger.error('controller/auth', 'Error processing user registration request', error)
        return reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}

export const loginRequestHandler = async (req: FastifyRequest<{ Body: UserLogin }>, reply: FastifyReply) => {
    logger.debug('controller/auth', 'Received user login request', {
        body: { ...req.body, password: 'qwqawa' }
    })
    try {
        const { identifier, password } = req.body
        if (!identifier || !password)
            return reply.status(400).send(structuredResponse(false, 400, 'message.auth.login.missing_fields'))

        const isEmailFlag = isEmail(identifier).status

        const result = await processUserLogin(isEmailFlag ? 'email' : 'username', identifier, password)
        if (!result.status) {
            await AuditService.recordAudit({
                action: 'user_login_failed',
                details: { identifier },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown'
            })
            return reply.status(400).send(structuredResponse(false, 400, 'message.auth.login.invalid_credentials'))
        }

        await AuditService.recordAudit({
            action: 'user_login_successful',
            details: { identifier },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'] || 'unknown'
        })

        const { sessionToken, ...safeSession } = result.data!.session || {}

        await updateUserLastLogin(result.data!.user.uid)

        const cookieOptions: SetSecureCookieConfig = {
            name: 'passport-session',
            value: sessionToken,
            options: {
                signed: true,
                httpOnly: true
            }
        }

        setSecureCookie(reply, cookieOptions)
        const safeReturn = { user: result.data!.user, session: safeSession }
        const toSnakeCase = objectToSnakeCase(safeReturn)

        return reply.status(200).send(structuredResponse(true, 200, 'message.auth.login.success', toSnakeCase))
    } catch (error) {
        logger.error('controller/auth', 'Error processing user login request', error)
        return reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}

export const logoutRequestHandler = async (req: FastifyRequest<{ Body?: UserLogout }>, reply: FastifyReply) => {
    logger.debug('controller/auth', 'Received user logout request')
    try {
        if (!req.session?.token) {
            await AuditService.recordAudit({
                action: 'user_logout_failed',
                details: { reason: 'not_logged_in' },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown'
            })
            return reply.status(400).send(structuredResponse(false, 400, 'message.auth.logout.not_logged_in'))
        }

        if (!req.body) {
            const destroySingleResult = await revokeSessionToken(req.session.token)
            if (!destroySingleResult.status) {
                await AuditService.recordAudit({
                    action: 'user_logout_failed',
                    details: { reason: 'revoke_session_failed', logoutAll: false },
                    ipAddress: req.ip,
                    userAgent: req.headers['user-agent'] || 'unknown',
                    userId: req.session?.data.user_id
                })
                return reply.status(500).send(structuredResponse(false, 500, 'message.auth.logout.failed'))
            }

            await AuditService.recordAudit({
                action: 'user_logout_successful',
                details: { logoutAll: false },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown',
                userId: req.session?.data.user_id
            })

            return reply
                .status(200)
                .send(structuredResponse(true, 200, 'message.auth.logout.success', { logout_all: false }))
        }

        const token = req.session.token
        const { includeCurrent, logoutAll } = req.body

        let destroyResult
        if (logoutAll) {
            destroyResult = await revokeAllSession(includeCurrent || false, token)
        } else {
            destroyResult = await revokeSessionToken(token)
        }

        if (!destroyResult.status) {
            await AuditService.recordAudit({
                action: 'user_logout_failed',
                details: { reason: 'revoke_session_failed', logoutAll: logoutAll || false },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown',
                userId: req.session?.data.user_id
            })
            return reply.status(500).send(structuredResponse(false, 500, 'message.auth.logout.failed'))
        }

        await AuditService.recordAudit({
            action: 'user_logout_successful',
            details: { logoutAll: logoutAll || false, includeCurrent: includeCurrent || false },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'] || 'unknown',
            userId: req.session?.data.user_id
        })

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'message.auth.logout.success', { logout_all: logoutAll || false }))
    } catch (error) {
        logger.error('controller/auth', 'Error when processing user logout request', error)
        return reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}

export const fetchUserProfilesHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('controller/auth', 'Received fetch user profiles request')
    if (!req.session?.data.user_id)
        return reply.status(400).send(structuredResponse(false, 400, 'message.auth.profile.unauthorized'))
    try {
        const userId = req.session?.data.user_id
        if (!userId) return reply.status(400).send(structuredResponse(false, 400, 'message.auth.profile.unauthorized'))

        const readResult = await findPlayerByUser(userId)
        if (readResult.code === 404)
            return reply.status(400).send(structuredResponse(false, 400, 'message.auth.profile.no_profiles_found'))

        if (!readResult.status)
            return reply.status(500).send(structuredResponse(false, 500, 'message.auth.profile.fetch_failed'))

        return reply.status(200).send(structuredResponse(true, 200, 'message.auth.profile.fetched', readResult.data))
    } catch (error) {
        logger.error('controller/auth', 'Error processing fetch user profiles request', error)
        return reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}

export const profileSelectHandler = async (
    req: FastifyRequest<{ Body: ProfileSelectRequest; Querystring: { ticket: string } }>,
    reply: FastifyReply
) => {
    logger.debug('controller/auth', 'Received profile selection request', { body: req.body })
    if (!req.session?.data.user_id)
        return reply.status(400).send(structuredResponse(false, 400, 'message.auth.profile.unauthorized'))
    if (!req.query.ticket || !req.body.profile_id)
        return reply.status(400).send(structuredResponse(false, 400, 'message.auth.profile.missing_fields'))

    const { profile_id: profileId } = req.body
    const { ticket } = req.query

    try {
        const ticketInfo = await findTicket(ticket)
        if (!ticketInfo.status || !ticketInfo.data)
            return reply.status(400).send(structuredResponse(false, 400, 'message.auth.profile.invalid_ticket'))

        if (ticketInfo.data.user_id !== req.session?.data.user_id)
            return reply.status(400).send(structuredResponse(false, 400, 'message.auth.profile.ticket_mismatch'))

        const processResult = await processProfileSelect(profileId, ticket, req.session.token)
        if (!processResult.status) {
            await AuditService.recordAudit({
                action: 'auth_profile_select_failed',
                details: { reason: processResult.message || 'process_profile_select_failed', profileId, ticket },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown',
                userId: req.session?.data.user_id,
                playerId: profileId
            })
            return reply.code(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
        }

        const redirect = ticketInfo.data.redirect_url || undefined
        const code = redirect ? 300 : 200
        const data = redirect ? { redirect_to: redirect } : undefined

        const profileCookieOptions: SetSecureCookieConfig = {
            name: 'miaomc-global-profile',
            value: profileId,
            options: {
                httpOnly: false
            }
        }

        setSecureCookie(reply, profileCookieOptions)

        await AuditService.recordAudit({
            action: 'auth_profile_select_success',
            details: { profileId, ticket, redirect },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'] || 'unknown',
            userId: req.session?.data.user_id,
            playerId: profileId
        })

        return reply
            .status(code)
            .send(structuredResponse(true, code, 'message.auth.profile.selected_successfully', data))
    } catch (error) {
        logger.error('controller/auth', 'Error processing profile selection request', error)
        return reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}

export const fetchCurrentUserHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('controller/auth', 'Received fetch current user request')

    try {
        if (!req.session?.data.user_id)
            return reply.status(400).send(structuredResponse(false, 400, 'message.auth.profile.unauthorized'))

        const processResult = await processReadCurrent(req.session.data)
        if (!processResult.status || !processResult.data)
            return reply.status(500).send(structuredResponse(false, 500, 'message.auth.current_user_fetch_failed'))

        return reply
            .status(200)
            .send(structuredResponse(true, 200, 'message.auth.current_user_fetched', processResult.data))
    } catch (error) {
        logger.error('controller/auth', 'Error processing fetch current user request', error)
        return reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}

export const checkCurrentSessionHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('controller/auth', 'Received check current session request')
    try {
        if (!req.session?.data.user_id)
            return reply.status(200).send(structuredResponse(false, 200, 'message.auth.profile.unauthorized'))

        return reply.status(200).send(
            structuredResponse(true, 200, 'message.auth.session.valid', {
                user_id: req.session.data.user_id,
                is_primary: req.session.data.is_primary
            })
        )
    } catch (error) {
        logger.error('controller/auth', 'Error processing check current session request', error)
        return reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}

export const userSettingsHandler = async (req: FastifyRequest<{ Body: UserSettings }>, reply: FastifyReply) => {
    logger.debug('controller/auth', 'Received user settings update request')
    if (!req.session?.data)
        return reply.status(400).send(structuredResponse(false, 400, 'message.auth.profile.unauthorized'))
    try {
        const updatePayload = req.body.updates ?? {}
        const userId = req.session.data.user_id

        const updateResult = await processUserUpdate(userId, updatePayload, req.body.credentials)

        if (!updateResult.status) {
            await AuditService.recordAudit({
                action: 'user_settings_update_failed',
                details: { reason: updateResult.message || 'user_settings_update_failed', updates: req.body.updates },
                ipAddress: req.ip,
                userAgent: req.headers['user-agent'] || 'unknown',
                userId
            })
            return reply
                .status(400)
                .send(structuredResponse(false, 400, updateResult.message || 'error.internal_server_error'))
        }

        await AuditService.recordAudit({
            action: 'user_settings_update_success',
            details: { updates: req.body.updates },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'] || 'unknown',
            userId
        })

        return reply
            .status(200)
            .send(
                structuredResponse(
                    true,
                    200,
                    updateResult.message || 'message.auth.user_settings_updated',
                    updateResult.data
                )
            )
    } catch (error) {
        logger.error('controller/auth', 'Error processing user settings update request', error)
        return reply.status(500).send(structuredResponse(false, 500, 'error.internal_server_error'))
    }
}
