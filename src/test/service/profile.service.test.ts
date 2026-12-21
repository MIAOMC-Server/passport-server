import { ProfileStatus } from '@generated/prisma/enums'
import { readProfileByPlayerUUID } from '@repo/player.repo'
import { deleteProfile, insertProfile, readProfile, updateProfile } from '@repo/profile.repo'
import { readUserProfileList } from '@repo/user.repo'
import { AuditService } from '@service/audit.service'
import { createProfile, editProfile, removeProfile, transferPrimaryProfile } from '@service/profile.service'
import { structuredReturn } from '@util/common.util'
import { lockOperation, unlockOperation } from '@util/lock.util'

jest.mock('@repo/index.repo', () => ({
    runInTransaction: async <T>(cb: () => Promise<T>) => cb()
}))

jest.mock('@repo/player.repo', () => ({
    readProfileByPlayerUUID: jest.fn()
}))

jest.mock('@repo/profile.repo', () => ({
    deleteProfile: jest.fn(),
    insertProfile: jest.fn(),
    isPlayerBelongsToUser: jest.fn(),
    readProfile: jest.fn(),
    readProfileList: jest.fn(),
    readProfileWithPlayer: jest.fn(),
    readProfileWithUser: jest.fn(),
    updateProfile: jest.fn()
}))

jest.mock('@repo/user.repo', () => ({
    readUserProfileList: jest.fn()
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

const mockRecordAudit = AuditService.recordAudit as jest.MockedFunction<typeof AuditService.recordAudit>
const mockRecordSecurityLog = AuditService.recordSecurityLog as jest.MockedFunction<
    typeof AuditService.recordSecurityLog
>
const mockLockOperation = lockOperation as jest.MockedFunction<typeof lockOperation>
const mockUnlockOperation = unlockOperation as jest.MockedFunction<typeof unlockOperation>

describe('profile.service audit logging', () => {
    beforeEach(() => {
        jest.resetAllMocks()
        mockLockOperation.mockResolvedValue(structuredReturn(true, 200, 'locked'))
        mockUnlockOperation.mockResolvedValue(structuredReturn(true, 200, 'unlocked'))
    })

    describe('createProfile', () => {
        it('records user.profile.create.success on success', async () => {
            ;(readProfileByPlayerUUID as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { profile: null })
            )
            ;(readUserProfileList as jest.Mock).mockResolvedValueOnce(structuredReturn(true, 200, 'ok', []))
            ;(insertProfile as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'prof-1', userId: 'user-1' })
            )

            const res = await createProfile('user-1', 'player-uuid-1', true)

            expect(res.status).toBe(true)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.profile.create.success',
                details: { profileId: 'prof-1', userId: 'user-1' },
                userId: 'user-1',
                profileId: 'prof-1'
            })
        })

        it('records user.profile.create.failed when profile already exists', async () => {
            ;(readProfileByPlayerUUID as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { profile: { id: 'existing' } })
            )

            const res = await createProfile('user-1', 'player-uuid-1', false)

            expect(res.status).toBe(false)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.profile.create.failed',
                details: { userId: 'user-1', errorReason: 'Profile already exists for this playerUUID' },
                userId: 'user-1'
            })
        })

        it('records user.profile.create.failed when lock acquisition fails', async () => {
            mockLockOperation.mockResolvedValueOnce(
                structuredReturn(false, 409, 'Profile creation is already in progress. Please wait.')
            )

            const res = await createProfile('user-1', 'player-uuid-1', false)

            expect(res.status).toBe(false)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.profile.create.failed',
                details: { userId: 'user-1', errorReason: 'Profile creation is already in progress. Please wait.' },
                userId: 'user-1'
            })
        })
    })

    describe('editProfile', () => {
        it('records user.profile.update.success with diffed changes', async () => {
            ;(readProfile as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'prof-1',
                    userId: 'user-1',
                    status: ProfileStatus.active,
                    statusReason: null,
                    isPrimary: false
                })
            )
            ;(updateProfile as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'prof-1', userId: 'user-1' })
            )

            const res = await editProfile('prof-1', {
                status: ProfileStatus.banned,
                statusReason: 'Abuse'
            })

            expect(res.status).toBe(true)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.profile.update.success',
                details: {
                    profileId: 'prof-1',
                    changes: {
                        status: { former: ProfileStatus.active, current: ProfileStatus.banned },
                        statusReason: { former: null, current: 'Abuse' }
                    }
                },
                userId: 'user-1',
                profileId: 'prof-1'
            })
        })

        it('records user.profile.update.failed when updateProfile fails', async () => {
            ;(readProfile as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', {
                    id: 'prof-1',
                    userId: 'user-1',
                    status: ProfileStatus.active,
                    statusReason: null,
                    isPrimary: false
                })
            )
            ;(updateProfile as jest.Mock).mockResolvedValueOnce(structuredReturn(false, 500, 'db error'))

            const res = await editProfile('prof-1', { status: ProfileStatus.suspended })

            expect(res.status).toBe(false)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.profile.update.failed',
                details: { profileId: 'prof-1', errorReason: 'db error' },
                userId: 'user-1',
                profileId: 'prof-1'
            })
        })

        it('records user.profile.update.failed when lock acquisition fails', async () => {
            mockLockOperation.mockResolvedValueOnce(
                structuredReturn(false, 409, 'Profile editing is already in progress. Please wait.')
            )

            const res = await editProfile('prof-1', { status: ProfileStatus.suspended })

            expect(res.status).toBe(false)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.profile.update.failed',
                details: { profileId: 'prof-1', errorReason: 'Profile editing is already in progress. Please wait.' },
                profileId: 'prof-1'
            })
        })
    })

    describe('removeProfile', () => {
        it('records user.profile.delete.success and user.profile.delete.failed', async () => {
            ;(deleteProfile as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { id: 'prof-1', userId: 'user-1' })
            )

            const okRes = await removeProfile('prof-1', 'User request')

            expect(okRes.status).toBe(true)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.profile.delete.success',
                details: { profileId: 'prof-1', reason: 'User request' },
                userId: 'user-1',
                profileId: 'prof-1'
            })

            mockRecordAudit.mockClear()
            ;(deleteProfile as jest.Mock).mockResolvedValueOnce(structuredReturn(false, 500, 'delete failed'))

            const failRes = await removeProfile('prof-1')

            expect(failRes.status).toBe(false)
            expect(mockRecordAudit).toHaveBeenCalledWith({
                action: 'user.profile.delete.failed',
                details: { profileId: 'prof-1', errorReason: 'delete failed' },
                profileId: 'prof-1'
            })
        })
    })

    describe('transferPrimaryProfile', () => {
        it('logs security event when target profile does not belong to user', async () => {
            ;(readUserProfileList as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', [{ id: 'own-prof', isPrimary: true }])
            )

            const res = await transferPrimaryProfile('user-1', 'other-prof')

            expect(res.status).toBe(false)
            expect(res.code).toBe(403)
            expect(mockRecordSecurityLog).toHaveBeenCalledWith({
                action: 'security.dangerouslyRequest.user.profile.profileThatNotBelongToUser',
                details: { userId: 'user-1', profileId: 'other-prof' }
            })
        })
    })
})
