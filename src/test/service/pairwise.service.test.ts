import { cache } from '@repo/cache.repo'
import * as pairwiseService from '@service/pairwise.service'
import { structuredReturn } from '@util/common.util'
import { lockOperation, unlockOperation } from '@util/lock.util'

jest.mock('@repo/cache.repo', () => ({
    cache: {
        readCache: jest.fn(),
        insertCache: jest.fn(),
        removeCache: jest.fn()
    }
}))

jest.mock('@util/lock.util', () => ({
    lockOperation: jest.fn(),
    unlockOperation: jest.fn()
}))

jest.mock('@repo/app.repo', () => ({
    readApp: jest.fn()
}))

jest.mock('@repo/pairwise.repo', () => ({
    insertPairwise: jest.fn(),
    readPairwise: jest.fn(),
    readPairwisedSubject: jest.fn()
}))

jest.mock('@util/logger.util', () => ({
    logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn()
    }
}))

const mockedCache = cache as jest.Mocked<typeof cache>
const mockedLockOperation = lockOperation as jest.MockedFunction<typeof lockOperation>
const mockedUnlockOperation = unlockOperation as jest.MockedFunction<typeof unlockOperation>

const getMockedRepo = () => {
    const appRepo = jest.requireMock('@repo/app.repo') as { readApp: jest.Mock }
    const pairwiseRepo = jest.requireMock('@repo/pairwise.repo') as {
        insertPairwise: jest.Mock
        readPairwise: jest.Mock
        readPairwisedSubject: jest.Mock
    }
    return { appRepo, pairwiseRepo }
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
            mockedLockOperation.mockResolvedValueOnce(structuredReturn(false, 429, 'Lock failed') as never)

            const result = await pairwiseService.createPairwiseIdentifier('a1', 'profile', 'p1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(429)
        })

        it('returns error when pairwise already exists', async () => {
            mockedLockOperation.mockResolvedValueOnce(structuredReturn(true, 200, 'ok') as never)
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwise.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { id: 'pw-1' }))

            const result = await pairwiseService.createPairwiseIdentifier('a1', 'profile', 'p1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(200)
        })

        it('returns error when app not found', async () => {
            mockedLockOperation.mockResolvedValueOnce(structuredReturn(true, 200, 'ok') as never)
            const { pairwiseRepo, appRepo } = getMockedRepo()
            pairwiseRepo.readPairwise.mockResolvedValueOnce(structuredReturn(true, 404, 'not found'))
            appRepo.readApp.mockResolvedValueOnce(structuredReturn(false, 404, 'App not found'))

            const result = await pairwiseService.createPairwiseIdentifier('a1', 'profile', 'p1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(404)
        })

        it('returns error when pairwise not enabled', async () => {
            mockedLockOperation.mockResolvedValueOnce(structuredReturn(true, 200, 'ok') as never)
            const { pairwiseRepo, appRepo } = getMockedRepo()
            pairwiseRepo.readPairwise.mockResolvedValueOnce(structuredReturn(true, 404, 'not found'))
            appRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    pairwise: false
                })
            )

            const result = await pairwiseService.createPairwiseIdentifier('a1', 'profile', 'p1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(400)
        })

        it('creates pairwise successfully for profile', async () => {
            mockedLockOperation.mockResolvedValueOnce(structuredReturn(true, 200, 'ok') as never)
            const { pairwiseRepo, appRepo } = getMockedRepo()
            pairwiseRepo.readPairwise.mockResolvedValueOnce(structuredReturn(true, 404, 'not found'))
            appRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    pairwise: true
                })
            )
            pairwiseRepo.insertPairwise.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'pw-1',
                    subjectType: 'profile',
                    profileId: 'p1',
                    appId: 'a1'
                })
            )

            const result = await pairwiseService.createPairwiseIdentifier('a1', 'profile', 'p1')

            expect(result.status).toBe(true)
            expect(pairwiseRepo.insertPairwise).toHaveBeenCalledWith('a1', 'profile', 'p1')
            expect(mockedCache.insertCache).toHaveBeenCalled()
        })

        it('creates pairwise successfully for user', async () => {
            mockedLockOperation.mockResolvedValueOnce(structuredReturn(true, 200, 'ok') as never)
            const { pairwiseRepo, appRepo } = getMockedRepo()
            pairwiseRepo.readPairwise.mockResolvedValueOnce(structuredReturn(true, 404, 'not found'))
            appRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    pairwise: true
                })
            )
            pairwiseRepo.insertPairwise.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'pw-2',
                    subjectType: 'user',
                    userId: 'u1',
                    appId: 'a1'
                })
            )

            const result = await pairwiseService.createPairwiseIdentifier('a1', 'user', 'u1')

            expect(result.status).toBe(true)
            expect(pairwiseRepo.insertPairwise).toHaveBeenCalledWith('a1', 'user', 'u1')
            expect(mockedCache.insertCache).toHaveBeenCalled()
        })

        it('returns error when insert fails', async () => {
            mockedLockOperation.mockResolvedValueOnce(structuredReturn(true, 200, 'ok') as never)
            const { pairwiseRepo, appRepo } = getMockedRepo()
            pairwiseRepo.readPairwise.mockResolvedValueOnce(structuredReturn(true, 404, 'not found'))
            appRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    pairwise: true
                })
            )
            pairwiseRepo.insertPairwise.mockResolvedValueOnce(structuredReturn(false, 500, 'DB error'))

            const result = await pairwiseService.createPairwiseIdentifier('a1', 'profile', 'p1')

            expect(result.status).toBe(false)
        })

        it('unlocks in finally block', async () => {
            mockedLockOperation.mockResolvedValueOnce(structuredReturn(true, 200, 'ok') as never)
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwise.mockRejectedValueOnce(new Error('DB error'))

            await pairwiseService.createPairwiseIdentifier('a1', 'profile', 'p1')

            expect(mockedUnlockOperation).toHaveBeenCalled()
        })
    })

    // ─── findPairwise ─────────────────────────────────────────────────

    describe('findPairwise', () => {
        it('returns from cache when available', async () => {
            mockedCache.readCache.mockResolvedValueOnce({ id: 'pw-1', profileId: 'p1', appId: 'a1' } as never)

            const result = await pairwiseService.findPairwise('a1', 'profile', 'p1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ id: 'pw-1', profileId: 'p1', appId: 'a1' })
        })

        it('returns from database and caches when not in cache', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwise.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-1', profileId: 'p1', appId: 'a1' })
            )

            const result = await pairwiseService.findPairwise('a1', 'profile', 'p1')

            expect(result.status).toBe(true)
            expect(mockedCache.insertCache).toHaveBeenCalled()
        })

        it('returns error when database lookup fails', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwise.mockResolvedValueOnce(structuredReturn(false, 500, 'DB error'))

            const result = await pairwiseService.findPairwise('a1', 'profile', 'p1')

            expect(result.status).toBe(false)
        })

        it('handles unexpected exceptions', async () => {
            mockedCache.readCache.mockRejectedValueOnce(new Error('boom'))

            const result = await pairwiseService.findPairwise('a1', 'profile', 'p1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })
    })

    // ─── ensurePairwiseIdentifier ─────────────────────────────────────

    describe('ensurePairwiseIdentifier', () => {
        it('returns from cache when available', async () => {
            mockedCache.readCache.mockResolvedValueOnce({ id: 'pw-1' } as never)

            const result = await pairwiseService.ensurePairwiseIdentifier('a1', 'profile', 'p1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ id: 'pw-1' })
        })

        it('returns undefined when pairwise not enabled for app', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)
            const { appRepo } = getMockedRepo()
            appRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    pairwise: false
                })
            )

            const result = await pairwiseService.ensurePairwiseIdentifier('a1', 'profile', 'p1')

            expect(result.status).toBe(true)
            expect(result.data == null).toBe(true)
        })

        it('returns error when app not found', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)
            const { appRepo } = getMockedRepo()
            appRepo.readApp.mockResolvedValueOnce(structuredReturn(false, 404, 'App not found'))

            const result = await pairwiseService.ensurePairwiseIdentifier('a1', 'profile', 'p1')

            expect(result.status).toBe(false)
        })

        it('returns existing pairwise from findPairwise', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)
            const { appRepo, pairwiseRepo } = getMockedRepo()
            appRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    pairwise: true
                })
            )
            // findPairwise reads cache again
            mockedCache.readCache.mockResolvedValueOnce(null)
            pairwiseRepo.readPairwise.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-1', profileId: 'p1', appId: 'a1' })
            )

            const result = await pairwiseService.ensurePairwiseIdentifier('a1', 'profile', 'p1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ id: 'pw-1', profileId: 'p1', appId: 'a1' })
        })

        it('creates new pairwise when not found', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)
            const { appRepo, pairwiseRepo } = getMockedRepo()
            appRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    pairwise: true
                })
            )
            // findPairwise: cache miss -> DB miss
            mockedCache.readCache.mockResolvedValueOnce(null)
            pairwiseRepo.readPairwise.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))
            // createPairwiseIdentifier: lock -> check exist -> readApp -> insert
            mockedLockOperation.mockResolvedValueOnce(structuredReturn(true, 200, 'ok') as never)
            pairwiseRepo.readPairwise.mockResolvedValueOnce(structuredReturn(true, 404, 'not found'))
            appRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'a1',
                    pairwise: true
                })
            )
            pairwiseRepo.insertPairwise.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-new', profileId: 'p1', appId: 'a1' })
            )

            const result = await pairwiseService.ensurePairwiseIdentifier('a1', 'profile', 'p1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ id: 'pw-new', profileId: 'p1', appId: 'a1' })
        })

        it('handles unexpected exceptions', async () => {
            mockedCache.readCache.mockRejectedValueOnce(new Error('boom'))

            const result = await pairwiseService.ensurePairwiseIdentifier('a1', 'profile', 'p1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })
    })

    // ─── findPairwisedSubject ─────────────────────────────────────────

    describe('findPairwisedSubject', () => {
        it('returns subject for valid pairwise ID', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwisedSubject.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-1', profileId: 'p1', userId: 'u1' })
            )

            const result = await pairwiseService.findPairwisedSubject('pw-1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ id: 'pw-1', profileId: 'p1', userId: 'u1' })
        })

        it('returns error when pairwise not found', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwisedSubject.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))

            const result = await pairwiseService.findPairwisedSubject('pw-invalid')

            expect(result.status).toBe(false)
            expect(result.code).toBe(404)
        })

        it('handles unexpected exceptions', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwisedSubject.mockRejectedValueOnce(new Error('boom'))

            const result = await pairwiseService.findPairwisedSubject('pw-1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })
    })

    // ─── findRealEmailByPairwiseId ────────────────────────────────────

    describe('findRealEmailByPairwiseId', () => {
        it('returns appId and realEmail for user subject type', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwisedSubject.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'pw-1',
                    appId: 'a1',
                    subjectType: 'user',
                    user: { email: 'user@example.com' }
                })
            )

            const result = await pairwiseService.findRealEmailByPairwiseId('pw-1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ appId: 'a1', realEmail: 'user@example.com' })
        })

        it('returns appId and realEmail for profile subject type', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwisedSubject.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'pw-1',
                    appId: 'a1',
                    subjectType: 'profile',
                    profile: { user: { email: 'profile-user@example.com' } }
                })
            )

            const result = await pairwiseService.findRealEmailByPairwiseId('pw-1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ appId: 'a1', realEmail: 'profile-user@example.com' })
        })

        it('returns error when user relation is missing for user subjectType', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwisedSubject.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'pw-1',
                    appId: 'a1',
                    subjectType: 'user',
                    user: null
                })
            )

            const result = await pairwiseService.findRealEmailByPairwiseId('pw-1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })

        it('returns error when profile relation is missing for profile subjectType', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwisedSubject.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'pw-1',
                    appId: 'a1',
                    subjectType: 'profile',
                    profile: null
                })
            )

            const result = await pairwiseService.findRealEmailByPairwiseId('pw-1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })

        it('returns error when pairwise not found', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwisedSubject.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))

            const result = await pairwiseService.findRealEmailByPairwiseId('pw-invalid')

            expect(result.status).toBe(false)
            expect(result.code).toBe(404)
        })

        it('handles unexpected exceptions', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwisedSubject.mockRejectedValueOnce(new Error('boom'))

            const result = await pairwiseService.findRealEmailByPairwiseId('pw-1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })
    })

    // ─── isPairwiseBelongingToApp ─────────────────────────────────────

    describe('isPairwiseBelongingToApp', () => {
        it('returns true when pairwise belongs to the app', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwisedSubject.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-1', appId: 'a1' })
            )

            const result = await pairwiseService.isPairwiseBelongingToApp('pw-1', 'a1')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ belongsTo: true })
        })

        it('returns false when pairwise belongs to a different app', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwisedSubject.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'pw-1', appId: 'a1' })
            )

            const result = await pairwiseService.isPairwiseBelongingToApp('pw-1', 'a2')

            expect(result.status).toBe(true)
            expect(result.data).toEqual({ belongsTo: false })
        })

        it('returns error when pairwise not found', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwisedSubject.mockResolvedValueOnce(structuredReturn(false, 404, 'not found'))

            const result = await pairwiseService.isPairwiseBelongingToApp('pw-invalid', 'a1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(404)
        })

        it('handles unexpected exceptions', async () => {
            const { pairwiseRepo } = getMockedRepo()
            pairwiseRepo.readPairwisedSubject.mockRejectedValueOnce(new Error('boom'))

            const result = await pairwiseService.isPairwiseBelongingToApp('pw-1', 'a1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })
    })
})
