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

import { SubjectType } from '@generated/prisma/enums'
import {
    oauthAuthorizeResponseSchema,
    oauthConsentResponseSchema,
    oauthIntrospectRedeemResponseSchema,
    oauthIntrospectRequireResponseSchema,
    oauthSubjectsElevationResponseSchema,
    oauthSubjectsSuccessResponseSchema,
    oauthTicketGenerateResponseSchema,
    oauthTicketRedeemResponseSchema
} from '@schema/api/oauth/response.schema'

import { createTestHarness, TestHarness } from '../harness/testHarness'

describe('OAuth API (black-box integration)', () => {
    let h: TestHarness

    beforeAll(async () => {
        h = await createTestHarness()
    })

    beforeEach(async () => {
        await h.reset()
    })

    afterAll(async () => {
        await h.close()
    })

    describe('POST /api/v1/oauth/ticket/generate (App HMAC boundary)', () => {
        it('rejects missing headers (400), invalid signature (401), and replayed nonce (400)', async () => {
            const appCred = await h.seedApp({
                subjectType: SubjectType.profile,
                callbackUrls: ['https://client.example.com/callback']
            })
            const body = { redirect_url: 'https://client.example.com/callback' }

            // 1. 缺少签名头 -> 400
            const missing = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/ticket/generate',
                payload: body
            })
            expect(missing.statusCode).toBe(400)

            // 2. 错误签名 -> 401
            const badSig = h.signAppHeaders(appCred, body, { signatureOverride: 'a'.repeat(64) })
            const invalid = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/ticket/generate',
                headers: badSig.headers,
                payload: badSig.rawBody
            })
            expect(invalid.statusCode).toBe(401)

            // 3. 合法签名 -> 200，重放同一 nonce -> 400
            const valid = h.signAppHeaders(appCred, body)
            const first = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/ticket/generate',
                headers: valid.headers,
                payload: valid.rawBody
            })
            expect(first.statusCode).toBe(200)
            expect(oauthTicketGenerateResponseSchema.safeParse(first.json().data).success).toBe(true)

            const replay = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/ticket/generate',
                headers: valid.headers,
                payload: valid.rawBody
            })
            expect(replay.statusCode).toBe(400)
            expect(replay.json().status).toBe(false)
        })

        it('rejects unregistered redirect_url', async () => {
            const appCred = await h.seedApp({
                subjectType: SubjectType.profile,
                callbackUrls: ['https://client.example.com/callback']
            })
            const req = h.signAppHeaders(appCred, { redirect_url: 'https://evil.example.com/steal' })

            const res = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/ticket/generate',
                headers: req.headers,
                payload: req.rawBody
            })

            expect(res.statusCode).toBe(400)
            expect(res.json().status).toBe(false)
        })
    })

    describe('Full Profile-mode OAuth lifecycle (ticket → subjects → consent → authorize → redeem → introspect)', () => {
        it('completes the entire OAuth & Introspect flow with pairwise ID and scoped claims', async () => {
            const user = await h.seedUser({ email: 'player@example.com', username: 'mc_player' })
            const seededProfile = await h.seedProfile({
                userId: user.id,
                playerName: 'Steve_MC',
                isPrimary: true
            })
            const appCred = await h.seedApp({
                subjectType: SubjectType.profile,
                callbackUrls: ['https://game.example.com/cb'],
                scopes: ['passport:identity:basic', 'passport:identity:email', 'passport:identity:real_id'],
                pairwise: true
            })
            const session = await h.issueSessionCookie(user.id, {
                isPrimary: true,
                profileId: seededProfile.profileId
            })

            // 1. App 生成 Ticket
            const genReq = h.signAppHeaders(appCred, { redirect_url: 'https://game.example.com/cb' })
            const genRes = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/ticket/generate',
                headers: genReq.headers,
                payload: genReq.rawBody
            })
            expect(genRes.statusCode).toBe(200)
            const genData = genRes.json().data
            expect(oauthTicketGenerateResponseSchema.safeParse(genData).success).toBe(true)
            const ticket: string = genData.ticket

            // 2. 用户拉取可选主体列表
            const subjectsRes = await h.app.inject({
                method: 'GET',
                url: `/api/v1/oauth/subjects?ticket=${encodeURIComponent(ticket)}`,
                headers: { cookie: session.cookieHeader }
            })
            expect(subjectsRes.statusCode).toBe(200)
            const subjectsData = subjectsRes.json().data
            expect(oauthSubjectsSuccessResponseSchema.safeParse(subjectsData).success).toBe(true)
            expect(subjectsData.subject_type).toBe('profile')
            expect(subjectsData.subjects).toHaveLength(1)
            expect(subjectsData.subjects[0]).toMatchObject({
                subject_id: seededProfile.profileId,
                subject_name: seededProfile.playerName,
                already_consented: false
            })

            // 3. 未授权前直接 authorize 应被拒绝
            const prematureAuth = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/authorize',
                headers: { cookie: session.cookieHeader },
                payload: { ticket, subject_id: seededProfile.profileId }
            })
            expect(prematureAuth.statusCode).toBe(403)

            // 4. 用户同意授权该 Profile
            const consentRes = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/consent',
                headers: { cookie: session.cookieHeader },
                payload: { ticket, subject_id: seededProfile.profileId }
            })
            expect(consentRes.statusCode).toBe(200)
            expect(oauthConsentResponseSchema.safeParse(consentRes.json().data).success).toBe(true)
            expect(consentRes.json().data).toEqual({ consent: true })

            // 5. 用户确认授权 -> 返回回调地址
            const authRes = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/authorize',
                headers: { cookie: session.cookieHeader },
                payload: { ticket, subject_id: seededProfile.profileId }
            })
            expect(authRes.statusCode).toBe(200)
            const authData = authRes.json().data
            expect(oauthAuthorizeResponseSchema.safeParse(authData).success).toBe(true)
            expect(authData.authorized).toBe(true)
            expect(authData.redirect_to).toContain('https://game.example.com/cb')

            // 6. App 兑换 Ticket 换取 Introspect Token
            const redeemTicketReq = h.signAppHeaders(appCred, { ticket })
            const redeemTicketRes = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/ticket/redeem',
                headers: redeemTicketReq.headers,
                payload: redeemTicketReq.rawBody
            })
            expect(redeemTicketRes.statusCode).toBe(200)
            const redeemTicketData = redeemTicketRes.json().data
            expect(oauthTicketRedeemResponseSchema.safeParse(redeemTicketData).success).toBe(true)
            const introspectToken: string = redeemTicketData.introspect_token

            // Ticket 不可二次兑换
            const doubleRedeemReq = h.signAppHeaders(appCred, { ticket })
            const doubleRedeemRes = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/ticket/redeem',
                headers: doubleRedeemReq.headers,
                payload: doubleRedeemReq.rawBody
            })
            expect(doubleRedeemRes.statusCode).toBeGreaterThanOrEqual(400)
            expect(doubleRedeemRes.json().status).toBe(false)

            // 7. App 使用 Introspect Token 获取主体与 required_data
            const redeemIntrospectReq = h.signAppHeaders(appCred)
            const redeemIntrospectRes = await h.app.inject({
                method: 'GET',
                url: '/api/v1/oauth/introspect/redeem',
                headers: {
                    ...redeemIntrospectReq.headers,
                    'x-miaomc-introspect': introspectToken
                }
            })
            expect(redeemIntrospectRes.statusCode).toBe(200)
            const introspectBody = redeemIntrospectRes.json().data
            expect(oauthIntrospectRedeemResponseSchema.safeParse(introspectBody).success).toBe(true)
            // pairwise=true 时返回的 subject_id 应为脱敏后的 pairwise ID，而非真实 profileId
            expect(introspectBody.introspect_data.subject_id).not.toBe(seededProfile.profileId)
            expect(introspectBody.introspect_data.meta_data.pairwised).toBe(true)
            expect(introspectBody.introspect_data.app_scope).toEqual([
                'passport:identity:basic',
                'passport:identity:email',
                'passport:identity:real_id'
            ])

            // 8. 按需提取 email 与 real_id 声明
            const reqEmail = h.signAppHeaders(appCred, { required: 'email' })
            const emailRes = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/introspect/require',
                headers: {
                    ...reqEmail.headers,
                    'x-miaomc-introspect': introspectToken
                },
                payload: reqEmail.rawBody
            })
            expect(emailRes.statusCode).toBe(200)
            expect(oauthIntrospectRequireResponseSchema.safeParse(emailRes.json().data).success).toBe(true)
            expect(emailRes.json().data).toEqual({ email: user.email })

            const reqRealId = h.signAppHeaders(appCred, { required: 'real_id' })
            const realIdRes = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/introspect/require',
                headers: {
                    ...reqRealId.headers,
                    'x-miaomc-introspect': introspectToken
                },
                payload: reqRealId.rawBody
            })
            expect(realIdRes.statusCode).toBe(200)
            expect(oauthIntrospectRequireResponseSchema.safeParse(realIdRes.json().data).success).toBe(true)
            expect(realIdRes.json().data).toEqual({ real_id: seededProfile.profileId })

            // 9. 刚签发的 Introspect Token 尚未到达轮换窗口 -> 返回 400
            const rotateReq = h.signAppHeaders(appCred)
            const rotateRes = await h.app.inject({
                method: 'GET',
                url: '/api/v1/oauth/introspect/rotate',
                headers: {
                    ...rotateReq.headers,
                    'x-miaomc-introspect': introspectToken
                }
            })
            expect(rotateRes.statusCode).toBe(400)
            expect(rotateRes.json().status).toBe(false)
        })
    })

    describe('User-mode OAuth & Session Elevation Guard', () => {
        it('requires primary session elevation for user-mode apps and succeeds once primary', async () => {
            const user = await h.seedUser({ email: 'owner@example.com', username: 'owner_user' })
            const appCred = await h.seedApp({
                subjectType: SubjectType.user,
                callbackUrls: ['https://portal.example.com/cb'],
                scopes: ['passport:identity:basic'],
                pairwise: false
            })

            // 生成 Ticket
            const genReq = h.signAppHeaders(appCred, { redirect_url: 'https://portal.example.com/cb' })
            const genRes = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/ticket/generate',
                headers: genReq.headers,
                payload: genReq.rawBody
            })
            expect(genRes.statusCode).toBe(200)
            const ticket: string = genRes.json().data.ticket

            // 非主 Session -> 返回 403 + need_elevation: true
            const secondary = await h.issueSessionCookie(user.id, { isPrimary: false })
            const denied = await h.app.inject({
                method: 'GET',
                url: `/api/v1/oauth/subjects?ticket=${encodeURIComponent(ticket)}`,
                headers: { cookie: secondary.cookieHeader }
            })
            expect(denied.statusCode).toBe(403)
            expect(denied.json().data).toEqual({ need_elevation: true })
            expect(oauthSubjectsElevationResponseSchema.safeParse(denied.json().data).success).toBe(true)

            // 主 Session -> 返回 user 主体信息
            const primary = await h.issueSessionCookie(user.id, { isPrimary: true })
            const ok = await h.app.inject({
                method: 'GET',
                url: `/api/v1/oauth/subjects?ticket=${encodeURIComponent(ticket)}`,
                headers: { cookie: primary.cookieHeader }
            })
            expect(ok.statusCode).toBe(200)
            const data = ok.json().data
            expect(oauthSubjectsSuccessResponseSchema.safeParse(data).success).toBe(true)
            expect(data.subject_type).toBe('user')
            expect(data.subject.subject_id).toBe(user.id)
        })
    })

    describe('Cross-user, cross-app, and scope security boundaries', () => {
        it('rejects unauthenticated access to user-facing OAuth routes', async () => {
            const res = await h.app.inject({
                method: 'GET',
                url: '/api/v1/oauth/subjects?ticket=any-ticket'
            })
            expect(res.statusCode).toBe(401)
        })

        it('forbids consenting another user profile and forbids another app from redeeming the ticket', async () => {
            const alice = await h.seedUser({ email: 'alice@example.com', username: 'alice' })
            const bob = await h.seedUser({ email: 'bob@example.com', username: 'bob' })
            const bobProfile = await h.seedProfile({ userId: bob.id, playerName: 'BobMC' })

            const appA = await h.seedApp({
                subjectType: SubjectType.profile,
                callbackUrls: ['https://a.example.com/cb']
            })
            const appB = await h.seedApp({
                subjectType: SubjectType.profile,
                callbackUrls: ['https://b.example.com/cb']
            })

            const genReq = h.signAppHeaders(appA, { redirect_url: 'https://a.example.com/cb' })
            const genRes = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/ticket/generate',
                headers: genReq.headers,
                payload: genReq.rawBody
            })
            const ticket: string = genRes.json().data.ticket

            // Alice 试图授权 Bob 的 profile -> 403
            const aliceSession = await h.issueSessionCookie(alice.id, { isPrimary: true })
            const stealConsent = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/consent',
                headers: { cookie: aliceSession.cookieHeader },
                payload: { ticket, subject_id: bobProfile.profileId }
            })
            expect(stealConsent.statusCode).toBe(403)

            // Bob 正常授权后，App B 试图兑换属于 App A 的 ticket -> 拒绝
            const bobSession = await h.issueSessionCookie(bob.id, { isPrimary: true, profileId: bobProfile.profileId })
            await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/consent',
                headers: { cookie: bobSession.cookieHeader },
                payload: { ticket, subject_id: bobProfile.profileId }
            })
            await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/authorize',
                headers: { cookie: bobSession.cookieHeader },
                payload: { ticket, subject_id: bobProfile.profileId }
            })

            const wrongAppRedeem = h.signAppHeaders(appB, { ticket })
            const redeemRes = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/ticket/redeem',
                headers: wrongAppRedeem.headers,
                payload: wrongAppRedeem.rawBody
            })
            expect(redeemRes.statusCode).toBeGreaterThanOrEqual(400)
            expect(redeemRes.json().status).toBe(false)
        })

        it('rejects /introspect/redeem without token (403) and rejects /introspect/require when app lacks scope (403)', async () => {
            const user = await h.seedUser({ email: 'scoped@example.com', username: 'scoped_u' })
            const scopedProfile = await h.seedProfile({ userId: user.id, playerName: 'ScopedMC' })
            // 仅授予 basic scope，不授予 email / real_id
            const appCred = await h.seedApp({
                subjectType: SubjectType.profile,
                callbackUrls: ['https://basic.example.com/cb'],
                scopes: ['passport:identity:basic'],
                pairwise: true
            })
            const session = await h.issueSessionCookie(user.id, {
                isPrimary: true,
                profileId: scopedProfile.profileId
            })

            // 缺少 introspect token -> 403
            const noTokenReq = h.signAppHeaders(appCred)
            const noTokenRes = await h.app.inject({
                method: 'GET',
                url: '/api/v1/oauth/introspect/redeem',
                headers: noTokenReq.headers
            })
            expect(noTokenRes.statusCode).toBe(403)

            // 走完授权拿 introspect token
            const genReq = h.signAppHeaders(appCred, { redirect_url: 'https://basic.example.com/cb' })
            const ticket: string = (
                await h.app.inject({
                    method: 'POST',
                    url: '/api/v1/oauth/ticket/generate',
                    headers: genReq.headers,
                    payload: genReq.rawBody
                })
            ).json().data.ticket

            await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/consent',
                headers: { cookie: session.cookieHeader },
                payload: { ticket, subject_id: scopedProfile.profileId }
            })
            await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/authorize',
                headers: { cookie: session.cookieHeader },
                payload: { ticket, subject_id: scopedProfile.profileId }
            })
            const redeemReq = h.signAppHeaders(appCred, { ticket })
            const introspectToken: string = (
                await h.app.inject({
                    method: 'POST',
                    url: '/api/v1/oauth/ticket/redeem',
                    headers: redeemReq.headers,
                    payload: redeemReq.rawBody
                })
            ).json().data.introspect_token

            // 越权请求 email -> 403
            const reqEmail = h.signAppHeaders(appCred, { required: 'email' })
            const emailRes = await h.app.inject({
                method: 'POST',
                url: '/api/v1/oauth/introspect/require',
                headers: {
                    ...reqEmail.headers,
                    'x-miaomc-introspect': introspectToken
                },
                payload: reqEmail.rawBody
            })
            expect(emailRes.statusCode).toBe(403)
            expect(emailRes.json().status).toBe(false)
        })
    })
})
