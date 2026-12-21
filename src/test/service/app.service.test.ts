import { buildCacheKey } from '@passport-types/cache.type'
import * as appRepo from '@repo/app.repo'
import { cache } from '@repo/cache.repo'
import * as appService from '@service/app.service'
import { AuditService } from '@service/audit.service'
import { currentTimestamp, structuredReturn } from '@util/common.util'
import { lockOperation, unlockOperation } from '@util/lock.util'

jest.mock('@repo/app.repo', () => ({
    areProfilesAuthorized: jest.fn(),
    batchDeleteConsentsByApp: jest.fn(),
    batchReadProfileAuthorizedAppsList: jest.fn(),
    deleteApp: jest.fn(),
    deleteProfileAuthorizations: jest.fn(),
    deleteUserAuthorizations: jest.fn(),
    insertApp: jest.fn(),
    insertProfileAuthorization: jest.fn(),
    insertUserAuthorization: jest.fn(),
    isProfileAuthorized: jest.fn(),
    isUserAuthorized: jest.fn(),
    readApp: jest.fn(),
    readAppList: jest.fn(),
    readAppListByUser: jest.fn(),
    readProfileAuthorizedAppsList: jest.fn(),
    readUserAuthorizedApps: jest.fn(),
    updateApp: jest.fn()
}))

jest.mock('@repo/cache.repo', () => ({
    cache: {
        readCache: jest.fn(),
        insertCache: jest.fn(),
        updateCache: jest.fn(),
        removeCache: jest.fn(),
        lockNonce: jest.fn()
    }
}))

jest.mock('@repo/pairwise.repo', () => ({
    batchDeletePairwiseByApp: jest.fn()
}))

jest.mock('@service/audit.service', () => ({
    AuditService: {
        recordAudit: jest.fn(),
        recordSecurityLog: jest.fn()
    }
}))

jest.mock('@util/lock.util', () => ({
    lockOperation: jest.fn(),
    unlockOperation: jest.fn()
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
        currentTimestamp: jest.fn()
    }
})

const mockedAppRepo = appRepo as jest.Mocked<typeof appRepo>
const mockedCache = cache as jest.Mocked<typeof cache>
const mockRecordAudit = AuditService.recordAudit as jest.MockedFunction<typeof AuditService.recordAudit>
const mockCurrentTimestamp = currentTimestamp as jest.MockedFunction<typeof currentTimestamp>
const mockLockOperation = lockOperation as jest.MockedFunction<typeof lockOperation>
const mockUnlockOperation = unlockOperation as jest.MockedFunction<typeof unlockOperation>

describe('app.service', () => {
    beforeEach(() => {
        jest.resetAllMocks()
    })

    afterEach(() => {
        jest.restoreAllMocks()
    })

    describe('isSubjectAuthorizedThisApp', () => {
        const appId = 'app-1'
        const subjectId = 'user-1'
        const authCacheKey = buildCacheKey('app.subjectAuthorized', {
            appId,
            subjectType: 'user',
            subjectId
        })
        const revokedAllAtKey = buildCacheKey('app.oauth.revokedAllAt', { appId })

        it('falls back to DB and returns authorized=true when stale cache is invalidated after re-authorization', async () => {
            mockedCache.readCache.mockImplementation(async (key: string) => {
                if (key === authCacheKey) return { authorized: true, consentAt: 1000 }
                if (key === revokedAllAtKey) return 2000
                return null
            })
            mockedCache.removeCache.mockResolvedValueOnce(true)
            mockCurrentTimestamp.mockReturnValue(3000)
            mockedAppRepo.isUserAuthorized.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { authorized: true })
            )
            mockedCache.insertCache.mockResolvedValueOnce(true)

            const result = await appService.isSubjectAuthorizedThisApp(appId, 'user', subjectId)

            expect(result).toEqual(
                structuredReturn(true, 200, 'Subject authorization check completed', { authorized: true })
            )
            expect(mockedCache.removeCache).toHaveBeenCalledWith(authCacheKey)
            expect(mockedAppRepo.isUserAuthorized).toHaveBeenCalledWith(subjectId, appId)
            expect(mockedCache.insertCache).toHaveBeenCalledWith(
                authCacheKey,
                { authorized: true, consentAt: 3000 },
                30 * 60
            )
        })

        it('falls back to DB and returns authorized=false when revoked and not re-authorized', async () => {
            mockedCache.readCache.mockImplementation(async (key: string) => {
                if (key === authCacheKey) return { authorized: true, consentAt: 1000 }
                if (key === revokedAllAtKey) return 2000
                return null
            })
            mockedCache.removeCache.mockResolvedValueOnce(true)
            mockCurrentTimestamp.mockReturnValue(3000)
            mockedAppRepo.isUserAuthorized.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { authorized: false })
            )

            const result = await appService.isSubjectAuthorizedThisApp(appId, 'user', subjectId)

            expect(result).toEqual(
                structuredReturn(true, 200, 'Subject authorization check completed', { authorized: false })
            )
            expect(mockedCache.removeCache).toHaveBeenCalledWith(authCacheKey)
            expect(mockedAppRepo.isUserAuthorized).toHaveBeenCalledWith(subjectId, appId)
            expect(mockedCache.insertCache).not.toHaveBeenCalled()
        })

        it('invalidates cache when revokedAllAt equals cached consentAt', async () => {
            mockedCache.readCache.mockImplementation(async (key: string) => {
                if (key === authCacheKey) return { authorized: true, consentAt: 2000 }
                if (key === revokedAllAtKey) return 2000
                return null
            })
            mockedCache.removeCache.mockResolvedValueOnce(true)
            mockCurrentTimestamp.mockReturnValue(2005)
            mockedAppRepo.isUserAuthorized.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { authorized: false })
            )

            const result = await appService.isSubjectAuthorizedThisApp(appId, 'user', subjectId)

            expect(result).toEqual(
                structuredReturn(true, 200, 'Subject authorization check completed', { authorized: false })
            )
            expect(mockedCache.removeCache).toHaveBeenCalledWith(authCacheKey)
            expect(mockedAppRepo.isUserAuthorized).toHaveBeenCalledWith(subjectId, appId)
        })

        it('returns authorized=true from cache without querying DB when consentAt is newer than revokedAllAt', async () => {
            mockedCache.readCache.mockImplementation(async (key: string) => {
                if (key === authCacheKey) return { authorized: true, consentAt: 3000 }
                if (key === revokedAllAtKey) return 2000
                return null
            })

            const result = await appService.isSubjectAuthorizedThisApp(appId, 'user', subjectId)

            expect(result).toEqual(
                structuredReturn(true, 200, 'Subject authorization check completed', { authorized: true })
            )
            expect(mockedCache.removeCache).not.toHaveBeenCalled()
            expect(mockedAppRepo.isUserAuthorized).not.toHaveBeenCalled()
        })
    })

    describe('authorizeApp', () => {
        it('removes stale subjectAuthorized cache after authorizing a user', async () => {
            const appId = 'app-1'
            const userId = 'user-1'
            const authCacheKey = buildCacheKey('app.subjectAuthorized', {
                appId,
                subjectType: 'user',
                subjectId: userId
            })

            mockedAppRepo.readApp.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { id: appId } as never))
            mockedAppRepo.isUserAuthorized.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { authorized: false })
            )
            mockedAppRepo.insertUserAuthorization.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockedCache.removeCache.mockResolvedValueOnce(true)

            const result = await appService.authorizeApp('user', userId, appId)

            expect(result).toEqual(structuredReturn(true, 200, 'App authorized successfully'))
            expect(mockedCache.removeCache).toHaveBeenCalledWith(authCacheKey)
        })

        it('removes stale subjectAuthorized cache after authorizing a profile', async () => {
            const appId = 'app-1'
            const profileId = 'profile-1'
            const authCacheKey = buildCacheKey('app.subjectAuthorized', {
                appId,
                subjectType: 'profile',
                subjectId: profileId
            })

            mockedAppRepo.readApp.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { id: appId } as never))
            mockedAppRepo.isProfileAuthorized.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { authorized: false })
            )
            mockedAppRepo.insertProfileAuthorization.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockedCache.removeCache.mockResolvedValueOnce(true)

            const result = await appService.authorizeApp('profile', profileId, appId)

            expect(result).toEqual(structuredReturn(true, 200, 'App authorized successfully'))
            expect(mockedCache.removeCache).toHaveBeenCalledWith(authCacheKey)
        })
    })

    describe('editApp', () => {
        it('deletes consents in DB before recording revokedAllAt timestamp when scopes change', async () => {
            const appId = 'app-1'
            const callOrder: string[] = []

            mockLockOperation.mockResolvedValueOnce(structuredReturn(true, 200, 'locked'))
            mockUnlockOperation.mockResolvedValueOnce(structuredReturn(true, 200, 'unlocked'))
            mockedAppRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: appId,
                    status: 'active',
                    subjectType: 'user',
                    scopes: ['passport:identity:none']
                } as never)
            )
            mockedAppRepo.updateApp.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockedAppRepo.batchDeleteConsentsByApp.mockImplementationOnce(async () => {
                callOrder.push('batchDeleteConsentsByApp')
                return structuredReturn(true, 200, 'ok', { deleted: 1 })
            })
            mockCurrentTimestamp.mockReturnValue(2500)
            mockedCache.insertCache.mockImplementationOnce(async () => {
                callOrder.push('insertCache:revokedAllAt')
                return true
            })
            mockedCache.removeCache.mockResolvedValueOnce(true)

            const result = await appService.editApp(appId, { scopes: ['passport:identity:basic'] }, true)

            expect(result).toEqual(structuredReturn(true, 200, 'App basic info updated successfully'))
            expect(callOrder).toEqual(['batchDeleteConsentsByApp', 'insertCache:revokedAllAt'])
            expect(mockCurrentTimestamp).toHaveBeenCalledWith('milliseconds')
            expect(mockedCache.insertCache).toHaveBeenCalledWith(
                buildCacheKey('app.oauth.revokedAllAt', { appId }),
                2500,
                60 * 60
            )
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.app.update.success',
                details: {
                    appId,
                    changes: {
                        scopes: {
                            former: 'passport:identity:none',
                            current: 'passport:identity:basic'
                        }
                    }
                },
                userId: undefined
            })
        })

        it('records user.app.update.success with diffed fields and user.app.update.failed on update error', async () => {
            const appId = 'app-1'
            mockLockOperation.mockResolvedValue(structuredReturn(true, 200, 'locked'))
            mockUnlockOperation.mockResolvedValue(structuredReturn(true, 200, 'unlocked'))

            const existingApp = {
                id: appId,
                name: 'Old Name',
                description: 'Old Desc',
                appIcon: null,
                appUrl: 'https://old.example.com',
                callbackUrls: ['https://old.example.com/cb'],
                status: 'active',
                isInternal: false,
                subjectType: 'user',
                scopes: ['passport:identity:none'],
                createdByUserId: 'user-1'
            }

            mockedAppRepo.readApp.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', existingApp as never))
            mockedAppRepo.updateApp.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockedCache.removeCache.mockResolvedValue(true)

            const okResult = await appService.editApp(appId, {
                status: 'suspended',
                info: { name: 'New Name' },
                callbackUrls: ['https://new.example.com/cb']
            })

            expect(okResult.status).toBe(true)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.app.update.success',
                details: {
                    appId,
                    changes: {
                        status: { former: 'active', current: 'suspended' },
                        name: { former: 'Old Name', current: 'New Name' },
                        callbackUrls: {
                            former: 'https://old.example.com/cb',
                            current: 'https://new.example.com/cb'
                        }
                    }
                },
                userId: 'user-1'
            })

            mockRecordAudit.mockClear()
            mockedAppRepo.readApp.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', existingApp as never))
            mockedAppRepo.updateApp.mockResolvedValueOnce(structuredReturn(false, 500, 'db error'))

            const failResult = await appService.editApp(appId, { info: { name: 'Fail Name' } })

            expect(failResult.status).toBe(false)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.app.update.failed',
                details: {
                    appId,
                    errorReason: 'Failed to update app basic info'
                },
                userId: 'user-1'
            })
        })
    })

    describe('createApp', () => {
        const baseParams: appService.CreateAppParams = {
            name: 'Demo App',
            description: 'Demo description',
            url: 'https://example.com',
            subjectType: 'user',
            scopes: ['passport:identity:basic']
        }

        it('records user.app.create.success without leaking secret', async () => {
            mockLockOperation.mockResolvedValueOnce(structuredReturn(true, 200, 'locked'))
            mockUnlockOperation.mockResolvedValueOnce(structuredReturn(true, 200, 'unlocked'))
            mockedAppRepo.insertApp.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { id: 'app-new' } as never))

            const result = await appService.createApp(baseParams, 'user-1')

            expect(result.status).toBe(true)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.app.create.success',
                details: {
                    appId: 'app-new',
                    userId: 'user-1'
                },
                userId: 'user-1'
            })
            const recordedDetails = mockRecordAudit.mock.calls[0][0].details
            expect(recordedDetails).not.toHaveProperty('secret')
        })

        it('records user.app.create.failed on invalid scopes and on insertApp failure', async () => {
            mockLockOperation.mockResolvedValue(structuredReturn(true, 200, 'locked'))
            mockUnlockOperation.mockResolvedValue(structuredReturn(true, 200, 'unlocked'))

            const invalidScopeRes = await appService.createApp(
                { ...baseParams, scopes: ['invalid:scope' as never] },
                'user-1'
            )

            expect(invalidScopeRes.status).toBe(false)
            expect(invalidScopeRes.code).toBe(400)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.app.create.failed',
                details: {
                    userId: 'user-1',
                    errorReason: 'Invalid app scopes provided'
                },
                userId: 'user-1'
            })

            mockRecordAudit.mockClear()
            mockedAppRepo.insertApp.mockResolvedValueOnce(structuredReturn(false, 500, 'Unique constraint violation'))

            const insertFailRes = await appService.createApp(baseParams, 'user-1')

            expect(insertFailRes.status).toBe(false)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.app.create.failed',
                details: {
                    userId: 'user-1',
                    errorReason: 'Unique constraint violation'
                },
                userId: 'user-1'
            })
        })
    })

    describe('rotateAppSecret', () => {
        it('records user.app.rotateSecret.success without leaking secret and failed on update error', async () => {
            mockedAppRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'app-1', createdByUserId: 'user-1' } as never)
            )
            mockedAppRepo.updateApp.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockedCache.removeCache.mockResolvedValueOnce(true)

            const okRes = await appService.rotateAppSecret('app-1')

            expect(okRes.status).toBe(true)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.app.rotateSecret.success',
                details: { appId: 'app-1' },
                userId: 'user-1'
            })
            expect(mockRecordAudit.mock.calls[0][0].details).not.toHaveProperty('newSecret')

            mockRecordAudit.mockClear()
            mockedAppRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'app-1', createdByUserId: 'user-1' } as never)
            )
            mockedAppRepo.updateApp.mockResolvedValueOnce(structuredReturn(false, 500, 'db error'))

            const failRes = await appService.rotateAppSecret('app-1')

            expect(failRes.status).toBe(false)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.app.rotateSecret.failed',
                details: {
                    appId: 'app-1',
                    errorReason: 'Failed to rotate app secret'
                },
                userId: 'user-1'
            })
        })
    })

    describe('removeApp', () => {
        it('records user.app.delete.success on success and user.app.delete.failed when deleteApp fails', async () => {
            const pairwiseRepo = jest.requireMock('@repo/pairwise.repo') as {
                batchDeletePairwiseByApp: jest.Mock
            }
            mockLockOperation.mockResolvedValue(structuredReturn(true, 200, 'locked'))
            mockUnlockOperation.mockResolvedValue(structuredReturn(true, 200, 'unlocked'))

            mockedAppRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'app-1',
                    subjectType: 'user',
                    createdByUserId: 'user-1'
                } as never)
            )
            mockedAppRepo.deleteApp.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockedAppRepo.batchDeleteConsentsByApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { deleted: 0 })
            )
            pairwiseRepo.batchDeletePairwiseByApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { deleted: 0 })
            )
            mockedCache.removeCache.mockResolvedValue(true)

            const okRes = await appService.removeApp('app-1', 'cleanup')

            expect(okRes.status).toBe(true)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.app.delete.success',
                details: { appId: 'app-1', reason: 'cleanup' },
                userId: 'user-1'
            })

            mockRecordAudit.mockClear()
            mockedAppRepo.readApp.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'app-1',
                    subjectType: 'user',
                    createdByUserId: 'user-1'
                } as never)
            )
            mockedAppRepo.deleteApp.mockResolvedValueOnce(structuredReturn(false, 500, 'db error'))

            const failRes = await appService.removeApp('app-1', 'cleanup')

            expect(failRes.status).toBe(false)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.app.delete.failed',
                details: { appId: 'app-1', errorReason: 'Failed to delete app' },
                userId: 'user-1'
            })
        })
    })
})
