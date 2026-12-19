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

import { createTestHarness, TestHarness } from '../harness/testHarness'

describe('GET /api/v1/user/me/activities (black-box integration)', () => {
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

    it('returns 401 when unauthenticated', async () => {
        const res = await h.app.inject({
            method: 'GET',
            url: '/api/v1/user/me/activities'
        })

        expect(res.statusCode).toBe(401)
        expect(res.json()).toMatchObject({ status: false, code: 401 })
    })

    it('returns 403 for non-primary session (sandboxed verifier session)', async () => {
        const user = await h.seedUser({ username: 'alice', email: 'alice@example.com' })
        const seeded = await h.seedProfile({ userId: user.id, playerName: 'AliceMC', isPrimary: true })
        const { cookieHeader } = await h.issueSessionCookie(user.id, { isPrimary: false, profileId: seeded.profileId })

        const res = await h.app.inject({
            method: 'GET',
            url: '/api/v1/user/me/activities',
            headers: { cookie: cookieHeader }
        })

        expect(res.statusCode).toBe(403)
        expect(res.json()).toMatchObject({ status: false, code: 403 })
    })

    it('returns only the current user login activities in descending order with profile enrichment and pagination', async () => {
        const user = await h.seedUser({ username: 'alice', email: 'alice@example.com' })
        const otherUser = await h.seedUser({ username: 'bob', email: 'bob@example.com' })
        const seeded = await h.seedProfile({ userId: user.id, playerName: 'AliceMC', isPrimary: true })
        const { cookieHeader } = await h.issueSessionCookie(user.id, { isPrimary: true })

        await h.db.auditLog.create({
            data: {
                action: 'user.verifier.login.success',
                details: { playerUUID: seeded.playerUuid, profileId: seeded.profileId },
                timestamp: new Date('2026-12-18T10:00:00.000Z'),
                ipAddress: '10.0.0.2',
                userAgent: 'MC-Client',
                requestId: 'req-verifier',
                userId: user.id,
                profileId: seeded.profileId
            }
        })
        await h.db.auditLog.create({
            data: {
                action: 'user.account.login.success',
                details: { userId: user.id },
                timestamp: new Date('2026-12-19T10:00:00.000Z'),
                ipAddress: '10.0.0.1',
                userAgent: 'Web-Browser',
                requestId: 'req-web',
                userId: user.id
            }
        })
        // 应被白名单过滤掉的非登录事件
        await h.db.auditLog.create({
            data: {
                action: 'user.account.update.success',
                details: { userId: user.id, changes: { displayName: { former: 'a', current: 'b' } } },
                timestamp: new Date('2026-12-19T11:00:00.000Z'),
                ipAddress: '10.0.0.1',
                userAgent: 'Web-Browser',
                userId: user.id
            }
        })
        await h.db.auditLog.create({
            data: {
                action: 'admin.user.account.update.success',
                details: { userId: user.id, operatorId: otherUser.id },
                timestamp: new Date('2026-12-19T12:00:00.000Z'),
                ipAddress: '192.168.1.99',
                userAgent: 'Admin-Browser',
                userId: user.id,
                operatorId: otherUser.id
            }
        })
        // 其他用户的登录事件，不应泄露
        await h.db.auditLog.create({
            data: {
                action: 'user.account.login.success',
                details: { userId: otherUser.id },
                timestamp: new Date('2026-12-19T13:00:00.000Z'),
                ipAddress: '172.16.0.1',
                userAgent: 'Bob-Browser',
                userId: otherUser.id
            }
        })

        const res = await h.app.inject({
            method: 'GET',
            url: '/api/v1/user/me/activities?offset=0&limit=10',
            headers: { cookie: cookieHeader }
        })

        expect(res.statusCode).toBe(200)
        const body = res.json()
        expect(body.status).toBe(true)
        expect(body.data.total).toBe(2)
        expect(body.data.offset).toBe(0)
        expect(body.data.limit).toBe(10)
        expect(body.data.items).toHaveLength(2)

        expect(body.data.items[0]).toMatchObject({
            category: 'auth',
            action: 'user.account.login.success',
            method: 'password',
            ip_address: '10.0.0.1',
            user_agent: 'Web-Browser',
            profile: null
        })
        expect(body.data.items[1]).toMatchObject({
            category: 'auth',
            action: 'user.verifier.login.success',
            method: 'verifier',
            ip_address: '10.0.0.2',
            user_agent: 'MC-Client',
            profile: {
                id: seeded.profileId,
                player_name: 'AliceMC',
                player_uuid: seeded.playerUuid
            }
        })

        // 翻页查询（offset=1&limit=1 应返回较早的那条 verifier 记录）
        const secondPage = await h.app.inject({
            method: 'GET',
            url: '/api/v1/user/me/activities?offset=1&limit=1',
            headers: { cookie: cookieHeader }
        })
        expect(secondPage.statusCode).toBe(200)
        expect(secondPage.json().data.total).toBe(2)
        expect(secondPage.json().data.offset).toBe(1)
        expect(secondPage.json().data.limit).toBe(1)
        expect(secondPage.json().data.items).toHaveLength(1)
        expect(secondPage.json().data.items[0].method).toBe('verifier')

        // 时间范围过滤（验证支持带时区偏移的 ISO 8601 时间戳）
        const filtered = await h.app.inject({
            method: 'GET',
            url: `/api/v1/user/me/activities?from=${encodeURIComponent('2026-12-19T08:00:00+08:00')}&to=${encodeURIComponent('2026-12-20T07:59:59+08:00')}`,
            headers: { cookie: cookieHeader }
        })
        expect(filtered.statusCode).toBe(200)
        expect(filtered.json().data.total).toBe(1)
        expect(filtered.json().data.items[0].method).toBe('password')
    })

    it('returns 400 when from is later than to, limit exceeds max, or offset exceeds max', async () => {
        const user = await h.seedUser({ username: 'alice', email: 'alice@example.com' })
        const { cookieHeader } = await h.issueSessionCookie(user.id, { isPrimary: true })

        const badRange = await h.app.inject({
            method: 'GET',
            url: '/api/v1/user/me/activities?from=2026-12-20T00:00:00.000Z&to=2026-12-19T00:00:00.000Z',
            headers: { cookie: cookieHeader }
        })
        expect(badRange.statusCode).toBe(400)

        const badLimit = await h.app.inject({
            method: 'GET',
            url: '/api/v1/user/me/activities?limit=51',
            headers: { cookie: cookieHeader }
        })
        expect(badLimit.statusCode).toBe(400)

        const badOffset = await h.app.inject({
            method: 'GET',
            url: '/api/v1/user/me/activities?offset=10001',
            headers: { cookie: cookieHeader }
        })
        expect(badOffset.statusCode).toBe(400)
    })
})
