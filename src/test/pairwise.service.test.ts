import { cache } from '@repo/cache.repo'
import * as pairwiseService from '@service/pairwise.service'
import { generateHex, structuredReturn } from '@util/common.util'

jest.mock('@repo/cache.repo', () => ({
    cache: {
        lock: jest.fn(),
        unlock: jest.fn(),
        readCache: jest.fn(),
        insertCache: jest.fn(),
        removeCache: jest.fn()
    }
}))

jest.mock('@repo/apps.repo', () => ({
    readApp: jest.fn()
}))

jest.mock('@repo/pairwise.repo', () => ({
    insertPairwise: jest.fn(),
    readPairwiseByProfileAndApp: jest.fn(),
    readPairwiseById: jest.fn(),
    readProfileByPairwiseId: jest.fn()
}))

jest.mock('@repo/user.repo', () => ({
    readUser: jest.fn()
}))

jest.mock('@util/logger.util', () => ({
    logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn()
    }
}))

jest.mock('@util/common.util', () => {
    const actual = jest.requireActual('@util/common.util')
    return {
        ...actual,
        generateHex: jest.fn()
    }
})

const mockedCache = cache as jest.Mocked<typeof cache>
const mockGenerateHex = generateHex as jest.MockedFunction<typeof generateHex>

const getMockedRepo = () => {
    const appsRepo = jest.requireMock('@repo/apps.repo') as { readApp: jest.Mock }
    const pairwiseRepo = jest.requireMock('@repo/pairwise.repo') as {
        insertPairwise: jest.Mock
        readPairwiseByProfileAndApp: jest.Mock
        readPairwiseById: jest.Mock
        readProfileByPairwiseId: jest.Mock
    }
    const userRepo = jest.requireMock('@repo/user.repo') as { readUser: jest.Mock }
    return { appsRepo, pairwiseRepo, userRepo }
}

describe('pairwise.service', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    afterEach(() => {
        jest.restoreAllMocks()
    })

    // ─── createPairwiseIdentifier ─────────────────────────────────────

    describe('createPairwiseIdentifier', () => {
        it('returns error when lock fails', async () => {
            mockedCache.lock.mockResolvedValueOnce(false as never)

            const result = await pairwiseService.createPairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(429)
        })

        it('returns error when pairwise already exists', async () => {
            mockedCache.lock.mockResolvedValueOnce(true as never)
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseByProfileAndApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-1' })
            )

            const result = await pairwiseService.createPairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(200)
        })

        it('returns error when app not found', async () => {
            mockedCache.lock.mockResolvedValueOnce(true as never)
            const { pairwiseRepo, appsRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseByProfileAndApp.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))
            appsRepo.readApp.mockResolvedValueOnce(structuredReturn(false, 404, 'App not found'))

            const result = await pairwiseService.createPairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(404)
        })

        it('creates pairwise without mail mask when disabled', async () => {
            mockedCache.lock.mockResolvedValueOnce(true as never)
            const { pairwiseRepo, appsRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseByProfileAndApp.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))
            appsRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    options: { pairwise: { mail_mask: false } }
                })
            )
            pairwiseRepo.insertPairwise.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-1', profileId: 'p1', appId: 'a1' })
            )

            const result = await pairwiseService.createPairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(true)
            expect(pairwiseRepo.insertPairwise).toHaveBeenCalledWith('p1', 'a1')
        })

        it('creates pairwise with mail mask (default behavior)', async () => {
            mockedCache.lock.mockResolvedValueOnce(true as never)
            const { pairwiseRepo, appsRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseByProfileAndApp.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))
            appsRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    options: { pairwise: { mail_mask: true } }
                })
            )
            mockGenerateHex.mockReturnValueOnce({ status: true, data: 'deadbeef' })
            pairwiseRepo.insertPairwise.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'pw-1',
                    profileId: 'p1',
                    appId: 'a1',
                    mailMask: 'deadbeef'
                })
            )

            const result = await pairwiseService.createPairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(true)
            expect(pairwiseRepo.insertPairwise).toHaveBeenCalledWith('p1', 'a1', 'deadbeef')
        })

        it('retries on mail mask collision and succeeds', async () => {
            mockedCache.lock.mockResolvedValueOnce(true as never)
            const { pairwiseRepo, appsRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseByProfileAndApp.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))
            appsRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    options: { pairwise: { mail_mask: true } }
                })
            )
            mockGenerateHex.mockReturnValueOnce({ status: true, data: 'dup1' })
            mockGenerateHex.mockReturnValueOnce({ status: true, data: 'unique1' })
            pairwiseRepo.insertPairwise
                .mockResolvedValueOnce(structuredReturn(false, 409, 'Unique constraint violation'))
                .mockResolvedValueOnce(
                    structuredReturn(true, 200, 'ok', { id: 'pw-1', profileId: 'p1', appId: 'a1', mailMask: 'unique1' })
                )

            const result = await pairwiseService.createPairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(true)
        })

        it('returns error after exhausting mail mask retries', async () => {
            mockedCache.lock.mockResolvedValueOnce(true as never)
            const { pairwiseRepo, appsRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseByProfileAndApp.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))
            appsRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    options: { pairwise: { mail_mask: true } }
                })
            )
            mockGenerateHex.mockReturnValue({ status: true, data: 'dup' })
            pairwiseRepo.insertPairwise.mockResolvedValue(structuredReturn(false, 409, 'conflict'))

            const result = await pairwiseService.createPairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })

        it('returns error when non-collision insert failure occurs', async () => {
            mockedCache.lock.mockResolvedValueOnce(true as never)
            const { pairwiseRepo, appsRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseByProfileAndApp.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))
            appsRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    options: { pairwise: { mail_mask: true } }
                })
            )
            mockGenerateHex.mockReturnValueOnce({ status: true, data: 'abc' })
            pairwiseRepo.insertPairwise.mockResolvedValueOnce(structuredReturn(false, 500, 'DB error'))

            const result = await pairwiseService.createPairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(false)
        })

        it('returns error when hex generation fails', async () => {
            mockedCache.lock.mockResolvedValueOnce(true as never)
            const { pairwiseRepo, appsRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseByProfileAndApp.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))
            appsRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    options: { pairwise: { mail_mask: true } }
                })
            )
            mockGenerateHex.mockReturnValueOnce({ status: false })

            const result = await pairwiseService.createPairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })

        it('unlocks in finally block', async () => {
            mockedCache.lock.mockResolvedValueOnce(false as never)

            await pairwiseService.createPairwiseIdentifier('p1', 'a1')

            expect(mockedCache.unlock).toHaveBeenCalled()
        })
    })

    // ─── findPairwiseIdentifier ───────────────────────────────────────

    describe('findPairwiseIdentifier', () => {
        it('returns from cache when available', async () => {
            mockedCache.readCache.mockResolvedValueOnce({ id: 'pw-1', profileId: 'p1', appId: 'a1' } as never)

            const result = await pairwiseService.findPairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ id: 'pw-1', profileId: 'p1', appId: 'a1' })
        })

        it('returns from database and caches when not in cache', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseByProfileAndApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-1', profileId: 'p1', appId: 'a1' })
            )

            const result = await pairwiseService.findPairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(true)
            expect(mockedCache.insertCache).toHaveBeenCalled()
        })

        it('returns error when database lookup fails', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseByProfileAndApp.mockResolvedValueOnce(structuredReturn(false, 500, 'DB error'))

            const result = await pairwiseService.findPairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(false)
        })

        it('handles unexpected exceptions', async () => {
            mockedCache.readCache.mockRejectedValueOnce(new Error('boom'))

            const result = await pairwiseService.findPairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })
    })

    // ─── ensurePairwiseIdentifier ─────────────────────────────────────

    describe('ensurePairwiseIdentifier', () => {
        it('returns from cache when available', async () => {
            mockedCache.readCache.mockResolvedValueOnce({ id: 'pw-1' } as never)

            const result = await pairwiseService.ensurePairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ id: 'pw-1' })
        })

        it('returns undefined when pairwise not enabled for app', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)
            const { appsRepo } = getMockedRepo()
            appsRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    options: { pairwise: { enabled: false } }
                })
            )

            const result = await pairwiseService.ensurePairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(true)
            expect(result.data == null).toBe(true)
        })

        it('returns error when app not found', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)
            const { appsRepo } = getMockedRepo()
            appsRepo.readApp.mockResolvedValueOnce(structuredReturn(false, 404, 'App not found'))

            const result = await pairwiseService.ensurePairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(false)
        })

        it('returns existing pairwise from findPairwiseIdentifier', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)
            const { appsRepo, pairwiseRepo } = getMockedRepo()
            appsRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    options: { pairwise: { enabled: true } }
                })
            )
            // findPairwiseIdentifier reads cache again
            mockedCache.readCache.mockResolvedValueOnce(null)
            pairwiseRepo.readPairwiseByProfileAndApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-1', profileId: 'p1', appId: 'a1' })
            )

            const result = await pairwiseService.ensurePairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ id: 'pw-1', profileId: 'p1', appId: 'a1' })
        })

        it('creates new pairwise when not found', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)
            const { appsRepo, pairwiseRepo } = getMockedRepo()
            appsRepo.readApp
                // ensurePairwiseIdentifier → readApp
                .mockResolvedValueOnce(
                    structuredReturn(true, 200, 'ok', {
                        id: 'a1',
                        options: { pairwise: { enabled: true, mail_mask: false } }
                    })
                )
            // findPairwiseIdentifier: cache miss → DB miss
            mockedCache.readCache.mockResolvedValueOnce(null)
            pairwiseRepo.readPairwiseByProfileAndApp.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))
            // createPairwiseIdentifier: lock → check exist → readApp → insert
            mockedCache.lock.mockResolvedValueOnce(true as never)
            pairwiseRepo.readPairwiseByProfileAndApp.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))
            appsRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    options: { pairwise: { enabled: true, mail_mask: false } }
                })
            )
            pairwiseRepo.insertPairwise.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-new', profileId: 'p1', appId: 'a1' })
            )

            const result = await pairwiseService.ensurePairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ id: 'pw-new', profileId: 'p1', appId: 'a1' })
        })

        it('handles unexpected exceptions', async () => {
            mockedCache.readCache.mockRejectedValueOnce(new Error('boom'))

            const result = await pairwiseService.ensurePairwiseIdentifier('p1', 'a1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })
    })

    // ─── findProfileByPairwiseIdentifier ──────────────────────────────

    describe('findProfileByPairwiseIdentifier', () => {
        it('returns profile for valid pairwise ID', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readProfileByPairwiseId.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'p1', userId: 'u1' })
            )

            const result = await pairwiseService.findProfileByPairwiseIdentifier('pw-1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ id: 'p1', userId: 'u1' })
        })

        it('returns error when pairwise not found', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readProfileByPairwiseId.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))

            const result = await pairwiseService.findProfileByPairwiseIdentifier('pw-invalid')

            expect(result.status).toBe(false)
            expect(result.code).toBe(404)
        })

        it('handles unexpected exceptions', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readProfileByPairwiseId.mockRejectedValueOnce(new Error('boom'))

            const result = await pairwiseService.findProfileByPairwiseIdentifier('pw-1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })
    })

    // ─── findRealEmailByPairwiseId ────────────────────────────────────

    describe('findRealEmailByPairwiseId', () => {
        it('returns appId and realEmail on success', async () => {
            const { pairwiseRepo, userRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseById.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-1', profileId: 'p1', appId: 'a1' })
            )
            pairwiseRepo.readProfileByPairwiseId.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'p1', userId: 'u1' })
            )
            userRepo.readUser.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'u1', email: 'real@example.com' })
            )

            const result = await pairwiseService.findRealEmailByPairwiseId('pw-1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ appId: 'a1', realEmail: 'real@example.com' })
        })

        it('returns error when pairwise not found', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseById.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))

            const result = await pairwiseService.findRealEmailByPairwiseId('pw-invalid')

            expect(result.status).toBe(false)
            expect(result.code).toBe(404)
        })

        it('returns error when profile lookup fails', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseById.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-1', profileId: 'p1', appId: 'a1' })
            )
            pairwiseRepo.readProfileByPairwiseId.mockResolvedValueOnce(
                structuredReturn(false, 404, 'Profile not found')
            )

            const result = await pairwiseService.findRealEmailByPairwiseId('pw-1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(404)
        })

        it('returns error when user lookup fails', async () => {
            const { pairwiseRepo, userRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseById.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-1', profileId: 'p1', appId: 'a1' })
            )
            pairwiseRepo.readProfileByPairwiseId.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'p1', userId: 'u1' })
            )
            userRepo.readUser.mockResolvedValueOnce(structuredReturn(false, 404, 'User not found'))

            const result = await pairwiseService.findRealEmailByPairwiseId('pw-1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(404)
        })

        it('handles unexpected exceptions', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseById.mockRejectedValueOnce(new Error('boom'))

            const result = await pairwiseService.findRealEmailByPairwiseId('pw-1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })
    })

    // ─── isPairwiseBelongToApp ────────────────────────────────────────

    describe('isPairwiseBelongToApp', () => {
        it('returns true when pairwise belongs to the app', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseById.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-1', appId: 'a1' })
            )

            const result = await pairwiseService.isPairwiseBelongToApp('pw-1', 'a1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ belongsTo: true })
        })

        it('returns false when pairwise belongs to a different app', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseById.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-1', appId: 'a1' })
            )

            const result = await pairwiseService.isPairwiseBelongToApp('pw-1', 'a2')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ belongsTo: false })
        })

        it('returns error when pairwise not found', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseById.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))

            const result = await pairwiseService.isPairwiseBelongToApp('pw-invalid', 'a1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(404)
        })

        it('handles unexpected exceptions', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwiseById.mockRejectedValueOnce(new Error('boom'))

            const result = await pairwiseService.isPairwiseBelongToApp('pw-1', 'a1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })
    })
})
