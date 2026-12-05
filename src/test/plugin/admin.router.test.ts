import { UserGlobalRole } from '@generated/prisma/enums'
import { adminRouter } from '@plugin/router/admin.router'
import Fastify, { FastifyInstance } from 'fastify'
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod'

// 只替换会读 Redis / Cookie 的 sessionHook：从测试请求头注入 session，其余钩子（adminGuard / primaryGuard / Zod 校验）全部走真实实现
jest.mock('@plugin/hook/session.hook', () => ({
    sessionHook: async (req: { headers: Record<string, string | undefined>; session?: unknown }) => {
        const raw = req.headers['x-test-session']
        req.session = raw ? JSON.parse(raw) : undefined
    }
}))

jest.mock('@service/context.service', () => ({
    ContextService: {
        setGlobalContext: jest.fn()
    }
}))

jest.mock('@util/logger.util', () => ({
    logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}))

jest.mock('@controller/admin.controller', () => {
    const ok = async (_req: unknown, reply: { status: (code: number) => { send: (body: unknown) => unknown } }) =>
        reply.status(200).send({ ok: true })

    return {
        adminOverviewHandler: ok,
        adminListUsersHandler: ok,
        adminGetUserDetailHandler: ok,
        adminUpdateUserStatusHandler: ok,
        adminUpdateUserRoleHandler: ok,
        adminRevokeUserSessionsHandler: ok,
        adminListProfilesHandler: ok,
        adminUpdateProfileStatusHandler: ok,
        adminListAppsHandler: ok,
        adminGetAppDetailHandler: ok,
        adminUpdateAppHandler: ok,
        adminDeleteAppHandler: ok,
        adminListAuditsHandler: ok,
        adminListSecurityAuditsHandler: ok,
        adminListSiteOptionsHandler: ok,
        adminUpdateSiteOptionHandler: ok
    }
})

const sessionHeader = (globalRole: UserGlobalRole, isPrimary: boolean) =>
    JSON.stringify({ token: 'test-token', data: { userId: 'user-1', globalRole, isPrimary } })

const INVALID_UUID_URL = '/api/v1/admin/users/not-a-uuid'
const VALID_UUID_URL = '/api/v1/admin/users/0b6b1f3e-6f0e-4c0e-9a55-8f6f1d3d2a11'

describe('admin.router guard chain', () => {
    let app: FastifyInstance

    beforeAll(async () => {
        app = Fastify()
        app.setValidatorCompiler(validatorCompiler)
        app.setSerializerCompiler(serializerCompiler)
        app.register(adminRouter, { prefix: '/api/v1/admin' })
        await app.ready()
    })

    afterAll(async () => {
        await app.close()
    })

    it('returns 404 (not 401) for unauthenticated requests', async () => {
        const res = await app.inject({ method: 'GET', url: VALID_UUID_URL })

        expect(res.statusCode).toBe(404)
    })

    it('returns 404 (not 400) for unauthenticated requests with invalid params', async () => {
        const res = await app.inject({ method: 'GET', url: INVALID_UUID_URL })

        expect(res.statusCode).toBe(404)
    })

    it('returns 404 (not 400/415) for unauthenticated requests with malformed JSON or invalid Content-Type', async () => {
        const badJson = await app.inject({
            method: 'PATCH',
            url: `${VALID_UUID_URL}/status`,
            headers: { 'content-type': 'application/json' },
            payload: '{bad json'
        })
        expect(badJson.statusCode).toBe(404)

        const badContentType = await app.inject({
            method: 'PATCH',
            url: `${VALID_UUID_URL}/status`,
            headers: { 'content-type': 'text/plain' },
            payload: 'hello'
        })
        expect(badContentType.statusCode).toBe(404)
    })

    it.each([UserGlobalRole.member, UserGlobalRole.moderator])(
        'returns 404 for %s even without a primary session, never hinting at elevation',
        async (role) => {
            const res = await app.inject({
                method: 'GET',
                url: INVALID_UUID_URL,
                headers: { 'x-test-session': sessionHeader(role, false) }
            })

            expect(res.statusCode).toBe(404)
        }
    )

    it('returns 403 for admins holding a non-primary session', async () => {
        const res = await app.inject({
            method: 'GET',
            url: VALID_UUID_URL,
            headers: { 'x-test-session': sessionHeader(UserGlobalRole.staff, false) }
        })

        expect(res.statusCode).toBe(403)
    })

    it('returns 400 only after the caller has passed the guards', async () => {
        const res = await app.inject({
            method: 'GET',
            url: INVALID_UUID_URL,
            headers: { 'x-test-session': sessionHeader(UserGlobalRole.staff, true) }
        })

        expect(res.statusCode).toBe(400)
    })

    it('allows staff and owner with a primary session', async () => {
        for (const role of [UserGlobalRole.staff, UserGlobalRole.owner]) {
            const res = await app.inject({
                method: 'GET',
                url: VALID_UUID_URL,
                headers: { 'x-test-session': sessionHeader(role, true) }
            })

            expect(res.statusCode).toBe(200)
        }
    })
})
