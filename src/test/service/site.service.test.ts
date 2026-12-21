import { buildCacheKey } from '@passport-types/cache.type'
import { cache } from '@repo/cache.repo'
import { insertSiteOption, readAllSiteOptions, readSiteOption, updateSiteOption } from '@repo/siteoptions.repo'
import { AuditService } from '@service/audit.service'
import { createSiteOption, editSiteOption, findPublicSiteConfigs, findSiteOption } from '@service/site.service'
import { structuredReturn } from '@util/common.util'

jest.mock('@repo/siteoptions.repo', () => ({
    insertSiteOption: jest.fn(),
    readSiteOption: jest.fn(),
    updateSiteOption: jest.fn(),
    deleteSiteOption: jest.fn(),
    readAllSiteOptions: jest.fn()
}))

jest.mock('@repo/cache.repo', () => ({
    cache: {
        readCache: jest.fn(),
        insertCache: jest.fn(),
        insertCachePermanently: jest.fn(),
        removeCache: jest.fn()
    }
}))

jest.mock('@service/audit.service', () => ({
    AuditService: {
        recordAudit: jest.fn()
    }
}))

jest.mock('@util/logger.util', () => ({
    logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
        critical: jest.fn()
    }
}))

describe('Site Service', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    describe('findSiteOption', () => {
        it('treats cached boolean false as a cache hit', async () => {
            ;(cache.readCache as jest.Mock).mockResolvedValue(false)

            const res = await findSiteOption('site.account.allowRegistrationDirectly')

            expect(res.status).toBe(true)
            expect(res.data).toBe(false)
            expect(readSiteOption).not.toHaveBeenCalled()
        })

        it('treats cached empty string as a cache hit', async () => {
            ;(cache.readCache as jest.Mock).mockResolvedValue('')

            const res = await findSiteOption('site.brand.logoUrl')

            expect(res.status).toBe(true)
            expect(res.data).toBe('')
            expect(readSiteOption).not.toHaveBeenCalled()
        })
    })

    describe('editSiteOption', () => {
        it('aborts without writing when reading the former value fails', async () => {
            ;(readSiteOption as jest.Mock).mockResolvedValue(structuredReturn(false, 500, 'db down'))

            const res = await editSiteOption('site.brand.title', 'New Title')

            expect(res.status).toBe(false)
            expect(res.code).toBe(500)
            expect(updateSiteOption).not.toHaveBeenCalled()
            expect(insertSiteOption).not.toHaveBeenCalled()
            expect(AuditService.recordAudit).toHaveBeenCalledWith({
                action: 'system.site.options.update.failed',
                details: { errorReason: 'db down' }
            })
            expect(AuditService.recordAudit).not.toHaveBeenCalledWith(
                expect.objectContaining({ action: 'system.site.options.update.success' })
            )
        })

        it('audits system.site.options.update.failed when updateSiteOption fails', async () => {
            ;(readSiteOption as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok', 'Old Title'))
            ;(updateSiteOption as jest.Mock).mockResolvedValue(structuredReturn(false, 500, 'write error'))

            const res = await editSiteOption('site.brand.title', 'New Title')

            expect(res.status).toBe(false)
            expect(AuditService.recordAudit).toHaveBeenCalledWith({
                action: 'system.site.options.update.failed',
                details: { errorReason: 'write error' }
            })
        })

        it('upserts a missing option via updateSiteOption and audits former as null', async () => {
            ;(readSiteOption as jest.Mock).mockResolvedValue(structuredReturn(true, 404, 'Site option not found'))
            ;(updateSiteOption as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', { id: 'site.brand.title' })
            )
            ;(cache.insertCachePermanently as jest.Mock).mockResolvedValue(true)

            const res = await editSiteOption('site.brand.title', 'New Title')

            expect(res.status).toBe(true)
            expect(insertSiteOption).not.toHaveBeenCalled()
            expect(updateSiteOption).toHaveBeenCalledWith('site.brand.title', 'New Title')
            expect(AuditService.recordAudit).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'system.site.options.update.success',
                    details: {
                        changes: { 'site.brand.title': { former: null, current: 'New Title' } }
                    }
                })
            )
        })

        it('audits the real former value when the option already exists', async () => {
            ;(readSiteOption as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok', 'Old Title'))
            ;(updateSiteOption as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', { id: 'site.brand.title' })
            )
            ;(cache.insertCachePermanently as jest.Mock).mockResolvedValue(true)

            await editSiteOption('site.brand.title', 'New Title')

            expect(AuditService.recordAudit).toHaveBeenCalledWith(
                expect.objectContaining({
                    details: {
                        changes: { 'site.brand.title': { former: 'Old Title', current: 'New Title' } }
                    }
                })
            )
        })

        it('invalidates both option cache and public configs cache when refreshing fails', async () => {
            ;(readSiteOption as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok', false))
            ;(updateSiteOption as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', { id: 'site.account.allowRegistrationDirectly' })
            )
            ;(cache.insertCachePermanently as jest.Mock).mockResolvedValue(false)
            ;(cache.removeCache as jest.Mock).mockResolvedValue(true)

            const res = await editSiteOption('site.account.allowRegistrationDirectly', true)

            expect(res.status).toBe(true)
            expect(cache.removeCache).toHaveBeenCalledWith(
                buildCacheKey('site.option', { optionKey: 'site.account.allowRegistrationDirectly' })
            )
            expect(cache.removeCache).toHaveBeenCalledWith(buildCacheKey('site.publicConfigs', {}))
        })
    })

    describe('findPublicSiteConfigs', () => {
        it('returns cached public site configs directly on cache hit', async () => {
            const cachedConfigs = {
                brand: {
                    title: 'Cached Title',
                    description: 'Cached Desc',
                    logoUrl: 'https://example.com/logo.png',
                    announcement: 'Hello'
                },
                landing: {
                    heroSubtitle: '一个账号即可访问',
                    heroTitle: '所有 MIAOMC 服务',
                    heroDescription: '安全、可信的统一鉴权服务'
                },
                account: {
                    allowRegistrationDirectly: true
                }
            }
            ;(cache.readCache as jest.Mock).mockResolvedValue(cachedConfigs)

            const res = await findPublicSiteConfigs()

            expect(res.status).toBe(true)
            expect(res.code).toBe(200)
            expect(res.data).toEqual(cachedConfigs)
            expect(readAllSiteOptions).not.toHaveBeenCalled()
        })

        it('reads database, applies defaults, falls back on malformed value types, strips unknown keys, and caches with TTL on miss', async () => {
            ;(cache.readCache as jest.Mock).mockResolvedValue(null)
            ;(readAllSiteOptions as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    'site.brand.title': 'MIAOMC Custom',
                    'site.brand.description': null,
                    'site.brand.announcement': 'Welcome!',
                    'site.landing.heroTitle': 12345,
                    'site.account.allowRegistrationDirectly': true,
                    'site.internal.secretKey': 'should-never-leak'
                })
            )
            ;(cache.insertCache as jest.Mock).mockResolvedValue(true)

            const res = await findPublicSiteConfigs()

            expect(res.status).toBe(true)
            expect(res.code).toBe(200)
            expect(res.data).toEqual({
                brand: {
                    title: 'MIAOMC Custom',
                    description: '',
                    logoUrl: '',
                    announcement: 'Welcome!'
                },
                landing: {
                    heroSubtitle: '一个账号即可访问',
                    heroTitle: '所有 MIAOMC 服务',
                    heroDescription:
                        '安全、可信的 MIAOMC 统一鉴权服务。\n使用统一控制台来畅游生态，构建并管理您的身份。'
                },
                account: {
                    allowRegistrationDirectly: true
                }
            })
            expect(cache.insertCache).toHaveBeenCalledWith(buildCacheKey('site.publicConfigs', {}), res.data, 300)
        })
    })

    describe('createSiteOption', () => {
        it('audits system.site.options.create.success on success and failed on insert error', async () => {
            ;(insertSiteOption as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { key: 'site.brand.title' })
            )
            ;(cache.insertCachePermanently as jest.Mock).mockResolvedValueOnce(true)
            ;(cache.removeCache as jest.Mock).mockResolvedValueOnce(true)

            const okRes = await createSiteOption('site.brand.title', 'Hello')

            expect(okRes.status).toBe(true)
            expect(AuditService.recordAudit).toHaveBeenCalledWith({
                action: 'system.site.options.create.success',
                details: {
                    optionName: 'site.brand.title',
                    value: JSON.stringify('Hello')
                }
            })

            ;(AuditService.recordAudit as jest.Mock).mockClear()
            ;(insertSiteOption as jest.Mock).mockResolvedValueOnce(structuredReturn(false, 500, 'insert failed'))

            const failRes = await createSiteOption('site.brand.title', 'Hello')

            expect(failRes.status).toBe(false)
            expect(AuditService.recordAudit).toHaveBeenCalledWith({
                action: 'system.site.options.create.failed',
                details: {
                    optionName: 'site.brand.title',
                    errorReason: 'insert failed'
                }
            })
        })
    })
})
