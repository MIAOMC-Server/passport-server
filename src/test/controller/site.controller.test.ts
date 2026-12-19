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

import { UserGlobalRole } from '@generated/prisma/enums'
import { buildCacheKey } from '@passport-types/cache.type'
import { SitePublicConfigsResponse, sitePublicConfigsResponseSchema } from '@schema/api/site/response.schema'
import { findPublicSiteConfigs } from '@service/site.service'
import { SnakeCaseProps } from '@util/common.util'

import { createTestHarness, TestHarness } from '../harness/testHarness'

describe('GET /api/v1/site/configs (contract & black-box integration)', () => {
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

    it('verifies service return type matches sitePublicConfigsResponseSchema after snake_case transformation', () => {
        type Check<T extends U, U> = T
        type TPublicConfigs = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof findPublicSiteConfigs>>['data']>>,
            SitePublicConfigsResponse
        >
        const dummy: [TPublicConfigs] | null = null
        expect(dummy).toBeNull()
    })

    it('returns default nested site configs without authentication and matches strict schema', async () => {
        const res = await h.app.inject({
            method: 'GET',
            url: '/api/v1/site/configs'
        })

        expect(res.statusCode).toBe(200)
        const body = res.json()
        expect(body.status).toBe(true)

        const parsed = sitePublicConfigsResponseSchema.strict().safeParse(body.data)
        expect(parsed.success).toBe(true)
        expect(body.data).toEqual({
            brand: {
                title: 'MIAOMC Passport',
                description: '',
                logo_url: '',
                announcement: ''
            },
            landing: {
                hero_subtitle: '一个账号即可访问',
                hero_title: '所有 MIAOMC 服务',
                hero_description: '安全、可信的 MIAOMC 统一鉴权服务。\n使用统一控制台来畅游生态，构建并管理您的身份。'
            },
            account: {
                allow_registration_directly: false
            }
        })
    })

    it('invalidates public config cache immediately after admin updates a site option', async () => {
        const admin = await h.seedUser({
            username: 'admin_owner',
            email: 'owner@example.com',
            globalRole: UserGlobalRole.owner
        })
        const { cookieHeader } = await h.issueSessionCookie(admin.id, { isPrimary: true })

        // 首次读取写入公开配置缓存
        const first = await h.app.inject({
            method: 'GET',
            url: '/api/v1/site/configs'
        })
        expect(first.statusCode).toBe(200)
        expect(first.json().data.brand.title).toBe('MIAOMC Passport')

        // 管理员更新站点标题与公告
        const updateTitle = await h.app.inject({
            method: 'PUT',
            url: '/api/v1/admin/site-options/site.brand.title',
            headers: { cookie: cookieHeader },
            payload: { value: 'MIAOMC 新通行证' }
        })
        expect(updateTitle.statusCode).toBe(200)

        const updateAnnouncement = await h.app.inject({
            method: 'PUT',
            url: '/api/v1/admin/site-options/site.brand.announcement',
            headers: { cookie: cookieHeader },
            payload: { value: '系统维护通知' }
        })
        expect(updateAnnouncement.statusCode).toBe(200)

        const updateHero = await h.app.inject({
            method: 'PUT',
            url: '/api/v1/admin/site-options/site.landing.heroTitle',
            headers: { cookie: cookieHeader },
            payload: { value: '所有喵服生态' }
        })
        expect(updateHero.statusCode).toBe(200)

        // 再次读取应立即看到更新后的值
        const second = await h.app.inject({
            method: 'GET',
            url: '/api/v1/site/configs'
        })
        expect(second.statusCode).toBe(200)
        expect(second.json().data).toEqual({
            brand: {
                title: 'MIAOMC 新通行证',
                description: '',
                logo_url: '',
                announcement: '系统维护通知'
            },
            landing: {
                hero_subtitle: '一个账号即可访问',
                hero_title: '所有喵服生态',
                hero_description: '安全、可信的 MIAOMC 统一鉴权服务。\n使用统一控制台来畅游生态，构建并管理您的身份。'
            },
            account: {
                allow_registration_directly: false
            }
        })
    })

    it('bypasses PoW challenge (999) when IP is flagged as requiring challenge', async () => {
        const challengeKey = buildCacheKey('guard.challenge', { ip: '127.0.0.1' })
        await h.cache.insertCache(challengeKey, { required: true, level: 'medium' }, 300)

        const res = await h.app.inject({
            method: 'GET',
            url: '/api/v1/site/configs',
            remoteAddress: '127.0.0.1'
        })

        expect(res.statusCode).toBe(200)
        expect(res.json().status).toBe(true)
    })
})
