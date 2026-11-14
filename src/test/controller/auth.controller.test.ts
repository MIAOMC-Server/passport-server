/* eslint-disable @typescript-eslint/no-explicit-any */
import {
    authSessionElevationHandler,
    checkIfLoginHandler,
    loginHandler,
    logoutHandler,
    registrationHandler,
    userFindPasswdHandler
} from '@controller/auth.controller'
import * as authProcessor from '@processor/auth.processor'
import * as sessionProcessor from '@processor/session.processor'
import {
    AuthCheckResponse,
    authCheckResponseSchema,
    AuthElevateSessionResponse,
    authElevateSessionResponseSchema,
    AuthFindPasswordResponse,
    authFindPasswordResponseSchema,
    AuthLoginResponse,
    authLoginResponseSchema,
    AuthLogoutResponse,
    authLogoutResponseSchema,
    AuthRegisterResponse,
    authRegisterResponseSchema
} from '@schema/api/auth/response.schema'
import * as passwdService from '@service/passwd.service'
import * as sessionService from '@service/session.service'
import { SnakeCaseProps, structuredReturn } from '@util/common.util'
import * as cookieUtil from '@util/cookie.util'
import * as getConfigUtil from '@util/getConfig.util'

jest.mock('@processor/auth.processor', () => ({
    processUserRegister: jest.fn(),
    processUserLogin: jest.fn(),
    processUserFindPasswd: jest.fn()
}))

jest.mock('@processor/session.processor', () => ({
    processSessionElevation: jest.fn()
}))

jest.mock('@service/introspect.service', () => ({
    revokeAllIntrospectsForUser: jest.fn()
}))

jest.mock('@service/session.service', () => ({
    revokeAllSessionsForUser: jest.fn(),
    revokeSession: jest.fn()
}))

jest.mock('@service/passwd.service', () => ({
    checkPasswd: jest.fn()
}))

jest.mock('@util/cookie.util', () => ({
    setSecureCookie: jest.fn(),
    clearSecureCookie: jest.fn()
}))

jest.mock('@util/getConfig.util', () => ({
    appConfig: jest.fn()
}))

jest.mock('@util/logger.util', () => ({
    logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn()
    }
}))

const createMockReply = () => {
    const reply: any = {}
    reply.statusCode = 200
    reply.payload = null
    reply.status = jest.fn((code: number) => {
        reply.statusCode = code
        return reply
    })
    reply.send = jest.fn((data: any) => {
        reply.payload = data
        return reply
    })
    return reply
}

describe('auth.controller response contract test', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    // ─── 0. 静态类型契约校验 (Compile-Time Type Contract) ───────────────
    it('verifies processor return types match API response schemas after snake_case transformation', () => {
        type Check<T extends U, U> = T

        type TRegisterUser = Check<
            SnakeCaseProps<{ userId: string; username: string; email: string }>,
            AuthRegisterResponse
        >
        type TRegisterOTP = Check<SnakeCaseProps<{ sentOTP: boolean }>, AuthRegisterResponse>
        type TLogin = Check<SnakeCaseProps<{ expired_at: number }>, AuthLoginResponse>
        type TLogout = Check<SnakeCaseProps<{ all?: boolean }>, AuthLogoutResponse>
        type TCheck = Check<SnakeCaseProps<{ is_login: boolean }>, AuthCheckResponse>
        type TFindPasswd = Check<
            SnakeCaseProps<Awaited<ReturnType<typeof authProcessor.processUserFindPasswd>>['data']>,
            AuthFindPasswordResponse
        >
        type TElevate = Check<null, AuthElevateSessionResponse>

        const dummy: [TRegisterUser, TRegisterOTP, TLogin, TLogout, TCheck, TFindPasswd, TElevate] = null as any
        expect(dummy).toBeNull()
    })

    // ─── 1. registrationHandler ────────────────────────────────────────
    describe('registrationHandler', () => {
        it('returns 200 with user data and strictly matches authRegisterResponseSchema', async () => {
            ;(getConfigUtil.appConfig as jest.Mock).mockReturnValue(true)
            ;(passwdService.checkPasswd as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Password is strong')
            )
            ;(authProcessor.processUserRegister as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'User registered successfully', {
                    user: {
                        id: 'user-uuid-1',
                        username: 'Steve',
                        email: 'steve@example.com'
                    },
                    session: { token: 'session-token-123' }
                })
            )

            const req: any = {
                url: '/api/v1/auth/register',
                method: 'POST',
                body: {
                    data: {
                        email: 'steve@example.com',
                        password: 'ValidPassword123!',
                        username: 'Steve'
                    }
                }
            }
            const reply = createMockReply()

            await registrationHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = authRegisterResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({
                user_id: 'user-uuid-1',
                username: 'Steve',
                email: 'steve@example.com'
            })
        })

        it('returns 202 with sent_otp and strictly matches authRegisterResponseSchema', async () => {
            ;(getConfigUtil.appConfig as jest.Mock).mockReturnValue(true)
            ;(passwdService.checkPasswd as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Password is strong')
            )
            ;(authProcessor.processUserRegister as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 202, 'OTP sent', { sentOTP: true })
            )

            const req: any = {
                url: '/api/v1/auth/register',
                method: 'POST',
                body: {
                    data: {
                        email: 'steve@example.com',
                        password: 'ValidPassword123!',
                        username: 'Steve'
                    }
                }
            }
            const reply = createMockReply()

            await registrationHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(202)
            expect(reply.payload.status).toBe(true)

            const parsed = authRegisterResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({ sent_otp: true })
        })

        it('returns 403 when registration is disabled', async () => {
            ;(getConfigUtil.appConfig as jest.Mock).mockReturnValue(false)

            const req: any = {
                url: '/api/v1/auth/register',
                method: 'POST',
                body: { data: { email: 'steve@example.com', password: 'ValidPassword123!' } }
            }
            const reply = createMockReply()

            await registrationHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(403)
            expect(reply.payload.status).toBe(false)
        })
    })

    // ─── 2. loginHandler ───────────────────────────────────────────────
    describe('loginHandler', () => {
        it('returns 200 and reply.payload.data strictly matches authLoginResponseSchema', async () => {
            ;(authProcessor.processUserLogin as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'User logged in successfully', {
                    token: 'session-token-123',
                    expiredAt: 1800000000
                })
            )

            const req: any = {
                url: '/api/v1/auth/login',
                method: 'POST',
                body: { identifier: 'steve@example.com', password: 'password123' }
            }
            const reply = createMockReply()

            await loginHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = authLoginResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({
                expired_at: 1800000000
            })
        })

        it('returns 400 when identifier or password is missing', async () => {
            const req: any = {
                url: '/api/v1/auth/login',
                method: 'POST',
                body: { identifier: 'steve@example.com' }
            }
            const reply = createMockReply()

            await loginHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(400)
            expect(reply.payload.status).toBe(false)
        })
    })

    // ─── 3. logoutHandler ──────────────────────────────────────────────
    describe('logoutHandler', () => {
        it('returns 200 and matches authLogoutResponseSchema for single session logout', async () => {
            ;(sessionService.revokeSession as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Session revoked')
            )

            const req: any = {
                url: '/api/v1/auth/logout',
                method: 'POST',
                session: { token: 'sess-token', data: { userId: 'user-1', isPrimary: false } },
                body: {}
            }
            const reply = createMockReply()

            await logoutHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = authLogoutResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(cookieUtil.clearSecureCookie).toHaveBeenCalledWith(reply, { name: 'passport-session' })
        })

        it('returns 401 when user is not logged in', async () => {
            const req: any = {
                url: '/api/v1/auth/logout',
                method: 'POST',
                session: null
            }
            const reply = createMockReply()

            await logoutHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(401)
            expect(reply.payload.status).toBe(false)
        })
    })

    // ─── 4. checkIfLoginHandler ────────────────────────────────────────
    describe('checkIfLoginHandler', () => {
        it('returns 200 with is_login: true when session exists and matches authCheckResponseSchema', async () => {
            const req: any = {
                url: '/api/v1/auth/check',
                method: 'GET',
                session: { token: 'sess-token', data: { userId: 'user-1' } }
            }
            const reply = createMockReply()

            await checkIfLoginHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = authCheckResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({ is_login: true })
        })

        it('returns 200 with is_login: false when session is missing and matches authCheckResponseSchema', async () => {
            const req: any = {
                url: '/api/v1/auth/check',
                method: 'GET',
                session: null
            }
            const reply = createMockReply()

            await checkIfLoginHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(false)

            const parsed = authCheckResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({ is_login: false })
        })
    })

    // ─── 5. userFindPasswdHandler ──────────────────────────────────────
    describe('userFindPasswdHandler', () => {
        it('returns 202 with sent_otp and matches authFindPasswordResponseSchema', async () => {
            ;(authProcessor.processUserFindPasswd as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 202, 'OTP sent', { sentOTP: true })
            )

            const req: any = {
                url: '/api/v1/auth/find-password',
                method: 'POST',
                body: { identifier: 'email', value: 'steve@example.com', new_password: 'NewPassword123!' }
            }
            const reply = createMockReply()

            await userFindPasswdHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(202)
            expect(reply.payload.status).toBe(true)

            const parsed = authFindPasswordResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({ sent_otp: true })
        })

        it('returns 200 with null data on password reset success and matches authFindPasswordResponseSchema', async () => {
            ;(authProcessor.processUserFindPasswd as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Password updated')
            )

            const req: any = {
                url: '/api/v1/auth/find-password',
                method: 'POST',
                body: {
                    identifier: 'email',
                    value: 'steve@example.com',
                    new_password: 'NewPassword123!',
                    otp: '123456'
                }
            }
            const reply = createMockReply()

            await userFindPasswdHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = authFindPasswordResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toBeNull()
        })
    })

    // ─── 6. authSessionElevationHandler ────────────────────────────────
    describe('authSessionElevationHandler', () => {
        it('returns 200 with null data and matches authElevateSessionResponseSchema', async () => {
            ;(sessionProcessor.processSessionElevation as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Session elevated successfully')
            )

            const req: any = {
                url: '/api/v1/auth/elevate',
                method: 'POST',
                session: { token: 'session-token', data: { userId: 'user-1', isPrimary: false } },
                body: { password: 'MasterPassword123!' }
            }
            const reply = createMockReply()

            await authSessionElevationHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = authElevateSessionResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toBeNull()
        })
    })
})
