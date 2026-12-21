import { applyTestEnvDefaults, createMemoryNodemailer, memoryCache, memoryDb } from '../harness/offlineEnv'

applyTestEnvDefaults()

jest.mock('@repo/index.repo', () => ({
    db: memoryDb,
    runInTransaction: async <T>(cb: () => Promise<T>) => cb()
}))
jest.mock('@repo/cache.repo', () => ({ cache: memoryCache }))
jest.mock('nodemailer', () => ({
    __esModule: true,
    default: createMemoryNodemailer()
}))

import { UserStatus } from '@generated/prisma/enums'
import {
    authCheckResponseSchema,
    authElevateSessionResponseSchema,
    authFindPasswordResponseSchema,
    authLoginResponseSchema,
    authLogoutResponseSchema,
    authRegisterResponseSchema
} from '@schema/api/auth/response.schema'
import bcrypt from 'bcryptjs'

import { createTestHarness, TestHarness } from '../harness/testHarness'

describe('Auth API (black-box integration)', () => {
    let h: TestHarness

    beforeAll(async () => {
        h = await createTestHarness()
    })

    beforeEach(async () => {
        await h.reset()
        process.env.APP_ALLOW_REGISTER = 'true'
    })

    afterAll(async () => {
        await h.close()
    })

    describe('POST /api/v1/auth/register', () => {
        it('returns 403 when registration is disabled', async () => {
            process.env.APP_ALLOW_REGISTER = 'false'

            const res = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/register',
                payload: {
                    data: {
                        email: 'newuser@example.com',
                        username: 'newuser',
                        password: 'StrongPassword123!'
                    }
                }
            })

            expect(res.statusCode).toBe(403)
            expect(res.json()).toMatchObject({ status: false, code: 403 })
        })

        it('returns 400 for invalid email or weak password', async () => {
            const res = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/register',
                payload: {
                    data: {
                        email: 'not-an-email',
                        username: 'newuser',
                        password: '123'
                    }
                }
            })

            expect(res.statusCode).toBe(400)
            expect(res.json().status).toBe(false)
        })

        it('completes full 2-step OTP registration and sets a working session cookie', async () => {
            const payload = {
                data: {
                    email: 'alice@example.com',
                    username: 'alice_reg',
                    password: 'StrongPassword123!'
                }
            }

            // Step 1: 无 OTP 请求 -> 触发真实 OTP 邮件发送并返回 202
            const step1 = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/register',
                payload
            })

            expect(step1.statusCode).toBe(202)
            const body1 = step1.json()
            expect(body1).toMatchObject({ status: true, code: 202, data: { sent_otp: true } })
            expect(authRegisterResponseSchema.safeParse(body1.data).success).toBe(true)

            const otp = h.getLatestOtp('alice@example.com')
            expect(otp).toBeTruthy()

            // Step 2a: 提交错误 OTP -> 拒绝注册
            const badOtp = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/register',
                payload: { ...payload, otp: '000000' }
            })
            expect(badOtp.statusCode).toBe(400)
            expect(badOtp.json().status).toBe(false)

            // Step 2b: 提交正确 OTP -> 注册成功并签发真实 session cookie
            const step2 = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/register',
                payload: { ...payload, otp }
            })

            expect(step2.statusCode).toBe(200)
            const body2 = step2.json()
            expect(body2).toMatchObject({
                status: true,
                code: 200,
                data: {
                    username: 'alice_reg',
                    email: 'alice@example.com'
                }
            })
            expect(authRegisterResponseSchema.safeParse(body2.data).success).toBe(true)

            const sessionCookie = h.extractCookieHeader(step2, 'passport-session')
            expect(sessionCookie).toBeTruthy()

            // 验证签发的 cookie 能直接通过 /auth/check
            const checkRes = await h.app.inject({
                method: 'GET',
                url: '/api/v1/auth/check',
                headers: { cookie: sessionCookie! }
            })
            expect(checkRes.statusCode).toBe(200)
            expect(checkRes.json()).toMatchObject({ status: true, code: 200, data: { is_login: true } })
        })
    })

    describe('POST /api/v1/auth/login & GET /api/v1/auth/check', () => {
        it('logs in with valid email or username credentials and validates session cookie', async () => {
            const user = await h.seedUser({
                email: 'bob@example.com',
                username: 'bob_player',
                password: 'BobPassword123!'
            })

            const res = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/login',
                payload: {
                    identifier: user.email,
                    password: user.password
                }
            })

            expect(res.statusCode).toBe(200)
            const body = res.json()
            expect(body.status).toBe(true)
            expect(authLoginResponseSchema.safeParse(body.data).success).toBe(true)

            const cookie = h.extractCookieHeader(res, 'passport-session')
            expect(cookie).toBeTruthy()

            // 用刚登录拿到的 cookie 访问 /check
            const checkRes = await h.app.inject({
                method: 'GET',
                url: '/api/v1/auth/check',
                headers: { cookie: cookie! }
            })
            expect(checkRes.statusCode).toBe(200)
            const checkBody = checkRes.json()
            expect(checkBody).toMatchObject({ status: true, code: 200, data: { is_login: true } })
            expect(authCheckResponseSchema.safeParse(checkBody.data).success).toBe(true)

            // 用用户名同样可以登录
            const byUsername = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/login',
                payload: {
                    identifier: user.username,
                    password: user.password
                }
            })
            expect(byUsername.statusCode).toBe(200)
            expect(byUsername.json().status).toBe(true)
        })

        it('returns 401 for wrong password or non-existent user', async () => {
            const user = await h.seedUser({
                email: 'charlie@example.com',
                password: 'RightPassword123!'
            })

            const wrongPass = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/login',
                payload: { identifier: user.email, password: 'WrongPassword123!' }
            })
            expect(wrongPass.statusCode).toBe(401)
            expect(wrongPass.json()).toMatchObject({ status: false, code: 401 })

            const unknownUser = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/login',
                payload: { identifier: 'nobody@example.com', password: 'RightPassword123!' }
            })
            expect(unknownUser.statusCode).toBe(401)
            expect(unknownUser.json()).toMatchObject({ status: false, code: 401 })
        })

        it('logs in a legacy bcrypt user and silently migrates stored hash to argon2id', async () => {
            const legacyRawPassword = 'LegacyUser123!' // ggignore
            const legacyBcryptHash = await bcrypt.hash(legacyRawPassword, 4)
            const seeded = await h.seedUser({
                email: 'legacy@example.com',
                password: legacyRawPassword
            })
            await memoryDb.user.update({
                where: { id: seeded.id },
                data: { password: legacyBcryptHash }
            })

            const firstLogin = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/login',
                payload: { identifier: seeded.email, password: legacyRawPassword }
            })
            expect(firstLogin.statusCode).toBe(200)
            expect(firstLogin.json()).toMatchObject({ status: true, code: 200 })

            const updatedUser = await memoryDb.user.findUnique({ where: { id: seeded.id } })
            expect(updatedUser?.password.startsWith('$argon2id$v=19$')).toBe(true)

            // 使用迁移后的 Argon2id 哈希再次登录也应成功
            const secondLogin = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/login',
                payload: { identifier: seeded.email, password: legacyRawPassword }
            })
            expect(secondLogin.statusCode).toBe(200)
            expect(secondLogin.json()).toMatchObject({ status: true, code: 200 })
        })

        it('returns 403 when user account is suspended', async () => {
            const user = await h.seedUser({
                email: 'suspended@example.com',
                password: 'ValidPassword123!',
                status: UserStatus.suspended
            })

            const res = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/login',
                payload: { identifier: user.email, password: user.password }
            })

            expect(res.statusCode).toBe(403)
            expect(res.json()).toMatchObject({ status: false, code: 403 })
        })

        it('returns 400 when identifier or password is missing', async () => {
            const res = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/login',
                payload: { identifier: '' }
            })

            expect(res.statusCode).toBe(400)
            expect(res.json().status).toBe(false)
        })

        it('returns is_login: false when unauthenticated or cookie is tampered', async () => {
            const noCookie = await h.app.inject({
                method: 'GET',
                url: '/api/v1/auth/check'
            })
            expect(noCookie.statusCode).toBe(200)
            expect(noCookie.json()).toMatchObject({ status: false, code: 401, data: { is_login: false } })
            expect(authCheckResponseSchema.safeParse(noCookie.json().data).success).toBe(true)

            const tampered = await h.app.inject({
                method: 'GET',
                url: '/api/v1/auth/check',
                headers: { cookie: 'passport-session=tampered-invalid-cookie' }
            })
            expect(tampered.statusCode).toBe(200)
            expect(tampered.json()).toMatchObject({ status: false, code: 401, data: { is_login: false } })
        })
    })

    describe('POST /api/v1/auth/logout', () => {
        it('returns 401 when not logged in', async () => {
            const res = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/logout',
                payload: { all: false }
            })

            expect(res.statusCode).toBe(401)
            expect(res.json()).toMatchObject({ status: false, code: 401 })
        })

        it('revokes current session and invalidates subsequent requests', async () => {
            const user = await h.seedUser()
            const session = await h.issueSessionCookie(user.id, { isPrimary: true })

            const res = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/logout',
                headers: { cookie: session.cookieHeader },
                payload: { all: false }
            })

            expect(res.statusCode).toBe(200)
            const body = res.json()
            expect(body).toMatchObject({ status: true, code: 200, data: { all: false } })
            expect(authLogoutResponseSchema.safeParse(body.data).success).toBe(true)

            // 登出后原 cookie 立刻失效
            const checkAfter = await h.app.inject({
                method: 'GET',
                url: '/api/v1/auth/check',
                headers: { cookie: session.cookieHeader }
            })
            expect(checkAfter.json()).toMatchObject({ status: false, code: 401, data: { is_login: false } })

            await new Promise((r) => setImmediate(r))
            const audits = await memoryDb.auditLog.findMany({})
            expect(audits.some((a) => a.action === 'user.account.logout' && a.userId === user.id)).toBe(true)
        })

        it('rejects global logout (all: true) for non-primary session and allows it for primary session', async () => {
            const user = await h.seedUser()
            const secondary = await h.issueSessionCookie(user.id, { isPrimary: false })
            const primary = await h.issueSessionCookie(user.id, { isPrimary: true })

            const denied = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/logout',
                headers: { cookie: secondary.cookieHeader },
                payload: { all: true }
            })
            expect(denied.statusCode).toBe(403)
            expect(denied.json()).toMatchObject({ status: false, code: 403 })

            const allowed = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/logout',
                headers: { cookie: primary.cookieHeader },
                payload: { all: true }
            })
            expect(allowed.statusCode).toBe(200)
            expect(allowed.json()).toMatchObject({ status: true, code: 200, data: { all: true } })

            // 两个 session 均已失效
            const checkSecondary = await h.app.inject({
                method: 'GET',
                url: '/api/v1/auth/check',
                headers: { cookie: secondary.cookieHeader }
            })
            expect(checkSecondary.json().data.is_login).toBe(false)

            await new Promise((r) => setImmediate(r))
            const audits = await memoryDb.auditLog.findMany({})
            expect(audits.some((a) => a.action === 'user.account.logoutAll' && a.userId === user.id)).toBe(true)
        })
    })

    describe('POST /api/v1/auth/find-password', () => {
        it('completes full 2-step OTP password reset and updates login credentials', async () => {
            const user = await h.seedUser({
                email: 'resetme@example.com',
                password: 'OldPassword123!'
            })

            // Step 1: 触发 OTP
            const step1 = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/find-password',
                payload: {
                    identifier: 'email',
                    value: user.email,
                    new_password: 'NewPassword456!'
                }
            })

            expect(step1.statusCode).toBe(202)
            expect(step1.json()).toMatchObject({ status: true, code: 202, data: { sent_otp: true } })
            expect(authFindPasswordResponseSchema.safeParse(step1.json().data).success).toBe(true)

            const otp = h.getLatestOtp(user.email)
            expect(otp).toBeTruthy()

            // Step 2: 提交正确 OTP 重置密码
            const step2 = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/find-password',
                payload: {
                    identifier: 'email',
                    value: user.email,
                    new_password: 'NewPassword456!',
                    otp
                }
            })

            expect(step2.statusCode).toBe(200)
            expect(step2.json()).toMatchObject({ status: true, code: 200 })
            expect(authFindPasswordResponseSchema.safeParse(step2.json().data).success).toBe(true)

            // 旧密码登录失败，新密码登录成功
            const oldLogin = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/login',
                payload: { identifier: user.email, password: 'OldPassword123!' }
            })
            expect(oldLogin.statusCode).toBe(401)

            const newLogin = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/login',
                payload: { identifier: user.email, password: 'NewPassword456!' }
            })
            expect(newLogin.statusCode).toBe(200)

            await new Promise((r) => setImmediate(r))
            const audits = await memoryDb.auditLog.findMany({})
            expect(audits.some((a) => a.action === 'user.account.password.reset.otpSent' && a.userId === user.id)).toBe(
                true
            )
            expect(audits.some((a) => a.action === 'user.account.password.reset.success' && a.userId === user.id)).toBe(
                true
            )
        })

        it('returns 200 sent_otp: true for non-existent user without sending email (anti-enumeration)', async () => {
            const res = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/find-password',
                payload: {
                    identifier: 'email',
                    value: 'ghost@example.com',
                    new_password: 'NewPassword456!'
                }
            })

            expect(res.statusCode).toBe(200)
            expect(res.json()).toMatchObject({ status: true, code: 200, data: { sent_otp: true } })
            expect(h.outbox).toHaveLength(0)

            await new Promise((r) => setImmediate(r))
            const audits = await memoryDb.auditLog.findMany({})
            expect(audits.some((a) => a.action === 'user.account.password.reset.failed')).toBe(true)
        })
    })

    describe('POST /api/v1/auth/session/elevate', () => {
        it('returns 401 when unauthenticated or password is incorrect', async () => {
            const unauth = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/session/elevate',
                payload: { password: 'AnyPassword123!' }
            })
            expect(unauth.statusCode).toBe(401)

            const user = await h.seedUser({ password: 'CorrectPassword123!' })
            const secondary = await h.issueSessionCookie(user.id, { isPrimary: false })

            const wrongPass = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/session/elevate',
                headers: { cookie: secondary.cookieHeader },
                payload: { password: 'WrongPassword123!' }
            })
            expect(wrongPass.statusCode).toBe(401)
            expect(wrongPass.json().status).toBe(false)
        })

        it('elevates a secondary session to primary so it can perform primary-only actions', async () => {
            const user = await h.seedUser({ password: 'CorrectPassword123!' })
            const secondary = await h.issueSessionCookie(user.id, { isPrimary: false })

            const res = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/session/elevate',
                headers: { cookie: secondary.cookieHeader },
                payload: { password: user.password }
            })

            expect(res.statusCode).toBe(200)
            expect(res.json()).toMatchObject({ status: true, code: 200 })
            expect(authElevateSessionResponseSchema.safeParse(res.json().data).success).toBe(true)

            // 提权后，原本被拒绝的全局登出现在应当成功
            const logoutAll = await h.app.inject({
                method: 'POST',
                url: '/api/v1/auth/logout',
                headers: { cookie: secondary.cookieHeader },
                payload: { all: true }
            })
            expect(logoutAll.statusCode).toBe(200)
            expect(logoutAll.json()).toMatchObject({ status: true, code: 200, data: { all: true } })
        })
    })
})
