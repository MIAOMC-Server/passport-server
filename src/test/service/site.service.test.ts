import { cache } from '@repo/cache.repo'
import { insertSiteOption, readSiteOption, updateSiteOption } from '@repo/siteoptions.repo'
import { AuditService } from '@service/audit.service'
import { editSiteOption, findSiteOption } from '@service/site.service'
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
            expect(AuditService.recordAudit).not.toHaveBeenCalled()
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

        it('invalidates the cache when refreshing it fails', async () => {
            ;(readSiteOption as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok', false))
            ;(updateSiteOption as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', { id: 'site.account.allowRegistrationDirectly' })
            )
            ;(cache.insertCachePermanently as jest.Mock).mockResolvedValue(false)
            ;(cache.removeCache as jest.Mock).mockResolvedValue(true)

            const res = await editSiteOption('site.account.allowRegistrationDirectly', true)

            expect(res.status).toBe(true)
            expect(cache.removeCache).toHaveBeenCalledTimes(1)
        })
    })
})
