import { AppStatus, ProfileStatus, UserGlobalRole, UserStatus } from '@generated/prisma/enums'
import { readAdminOverviewStats } from '@repo/admin.repo'
import { cache } from '@repo/cache.repo'
import { readProfile } from '@repo/profile.repo'
import { readUser, updateUser } from '@repo/user.repo'
import {
    editAdminApp,
    editAdminProfileStatus,
    editAdminSiteOption,
    editAdminUserRole,
    editAdminUserStatus,
    findAdminAuditList,
    findAdminOverview,
    findAdminSecurityAuditList,
    removeAdminApp,
    revokeAdminUserSessions
} from '@service/admin.service'
import { editApp, findApp, removeApp } from '@service/app.service'
import { AuditService } from '@service/audit.service'
import { revokeAllIntrospectsForUser } from '@service/introspect.service'
import { editProfile } from '@service/profile.service'
import { revokeAllSessionsForUser } from '@service/session.service'
import { editSiteOption } from '@service/site.service'
import { structuredReturn } from '@util/common.util'

jest.mock('@repo/admin.repo', () => ({
    readAdminOverviewStats: jest.fn()
}))

jest.mock('@repo/cache.repo', () => ({
    cache: {
        readCache: jest.fn(),
        insertCache: jest.fn()
    }
}))

jest.mock('@repo/user.repo', () => ({
    readUser: jest.fn(),
    updateUser: jest.fn()
}))

jest.mock('@repo/profile.repo', () => ({
    readProfile: jest.fn()
}))

jest.mock('@service/user.service', () => ({
    findUserList: jest.fn()
}))

jest.mock('@service/app.service', () => ({
    findApp: jest.fn(),
    findAppList: jest.fn(),
    editApp: jest.fn(),
    removeApp: jest.fn(),
    findAppListByUser: jest.fn(),
    findUserAuthorizedList: jest.fn()
}))

jest.mock('@service/profile.service', () => ({
    editProfile: jest.fn(),
    findProfileList: jest.fn(),
    findProfileListByUser: jest.fn()
}))

jest.mock('@service/session.service', () => ({
    revokeAllSessionsForUser: jest.fn()
}))

jest.mock('@service/introspect.service', () => ({
    revokeAllIntrospectsForUser: jest.fn()
}))

jest.mock('@service/site.service', () => ({
    findAllSiteOptions: jest.fn(),
    editSiteOption: jest.fn()
}))

jest.mock('@service/audit.service', () => ({
    AuditService: {
        recordAudit: jest.fn(),
        recordSecurityLog: jest.fn(),
        listAudits: jest.fn(),
        listSecurityAudits: jest.fn()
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

describe('Admin Service', () => {
    const ownerOperator = { userId: 'owner-1', globalRole: UserGlobalRole.owner }
    const staffOperator = { userId: 'staff-1', globalRole: UserGlobalRole.staff }

    beforeEach(() => {
        jest.clearAllMocks()
    })

    describe('findAdminOverview', () => {
        it('returns cached overview without querying DB when cache hits', async () => {
            const cachedPayload = { users: { total: 5 }, cachedAt: '2026-12-03T07:00:00.000Z' }
            ;(cache.readCache as jest.Mock).mockResolvedValue(cachedPayload)

            const res = await findAdminOverview()

            expect(res.status).toBe(true)
            expect(res.data).toEqual(cachedPayload)
            expect(readAdminOverviewStats).not.toHaveBeenCalled()
        })

        it('queries DB and writes 1-hour cache on cache miss', async () => {
            ;(cache.readCache as jest.Mock).mockResolvedValue(null)
            ;(readAdminOverviewStats as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', { users: { total: 10 } })
            )
            ;(cache.insertCache as jest.Mock).mockResolvedValue(true)

            const res = await findAdminOverview()

            expect(res.status).toBe(true)
            expect(readAdminOverviewStats).toHaveBeenCalledTimes(1)
            expect(cache.insertCache).toHaveBeenCalledWith(
                'admin:overview:stats',
                expect.objectContaining({ users: { total: 10 }, cachedAt: expect.any(String) }),
                3600
            )
        })

        it('bypasses cache read and refreshes cache when forceRefresh is true', async () => {
            ;(readAdminOverviewStats as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', { users: { total: 12 } })
            )
            ;(cache.insertCache as jest.Mock).mockResolvedValue(true)

            const res = await findAdminOverview(true)

            expect(res.status).toBe(true)
            expect(cache.readCache).not.toHaveBeenCalled()
            expect(readAdminOverviewStats).toHaveBeenCalledTimes(1)
            expect(cache.insertCache).toHaveBeenCalledWith(
                'admin:overview:stats',
                expect.objectContaining({ users: { total: 12 }, cachedAt: expect.any(String) }),
                3600
            )
        })
    })

    describe('editAdminUserStatus', () => {
        it('rejects operating on own account with 403', async () => {
            ;(readUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'staff-1',
                    status: UserStatus.active,
                    statusReason: null,
                    globalRole: UserGlobalRole.staff
                })
            )

            const res = await editAdminUserStatus(staffOperator, 'staff-1', UserStatus.banned, 'self')

            expect(res.status).toBe(false)
            expect(res.code).toBe(403)
            expect(updateUser).not.toHaveBeenCalled()
        })

        it('rejects staff operating on owner or peer staff with 403', async () => {
            ;(readUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'owner-1',
                    status: UserStatus.active,
                    statusReason: null,
                    globalRole: UserGlobalRole.owner
                })
            )

            const res = await editAdminUserStatus(staffOperator, 'owner-1', UserStatus.banned, 'nope')

            expect(res.status).toBe(false)
            expect(res.code).toBe(403)
            expect(updateUser).not.toHaveBeenCalled()
        })

        it('bans member, records audit, and revokes sessions + introspects', async () => {
            ;(readUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'member-1',
                    status: UserStatus.active,
                    statusReason: null,
                    globalRole: UserGlobalRole.member
                })
            )
            ;(updateUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'member-1',
                    status: UserStatus.banned,
                    statusReason: 'Cheating',
                    globalRole: UserGlobalRole.member
                })
            )
            ;(revokeAllSessionsForUser as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok'))
            ;(revokeAllIntrospectsForUser as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok'))

            const res = await editAdminUserStatus(staffOperator, 'member-1', UserStatus.banned, 'Cheating')

            expect(res.status).toBe(true)
            expect(res.code).toBe(200)
            expect(updateUser).toHaveBeenCalledWith(
                'member-1',
                expect.objectContaining({ status: UserStatus.banned, statusReason: 'Cheating' })
            )
            expect(AuditService.recordAudit).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'user.account.update.success',
                    userId: 'member-1'
                })
            )
            expect(revokeAllSessionsForUser).toHaveBeenCalledWith('member-1')
            expect(revokeAllIntrospectsForUser).toHaveBeenCalledWith('member-1')
            expect(res.data?.revoked).toEqual({ sessions: true, introspects: true })
        })

        it('clears statusReason when restoring to active without explicit reason', async () => {
            ;(readUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'member-1',
                    status: UserStatus.banned,
                    statusReason: 'Old reason',
                    globalRole: UserGlobalRole.member
                })
            )
            ;(updateUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'member-1',
                    status: UserStatus.active,
                    statusReason: null,
                    globalRole: UserGlobalRole.member
                })
            )

            const res = await editAdminUserStatus(staffOperator, 'member-1', UserStatus.active)

            expect(res.status).toBe(true)
            expect(updateUser).toHaveBeenCalledWith(
                'member-1',
                expect.objectContaining({ status: UserStatus.active, statusReason: null })
            )
            expect(revokeAllSessionsForUser).not.toHaveBeenCalled()
            expect(revokeAllIntrospectsForUser).not.toHaveBeenCalled()
        })
    })

    describe('editAdminUserRole', () => {
        it('rejects non-owner operators with 403', async () => {
            const res = await editAdminUserRole(staffOperator, 'member-1', UserGlobalRole.moderator)

            expect(res.status).toBe(false)
            expect(res.code).toBe(403)
            expect(readUser).not.toHaveBeenCalled()
        })

        it('allows owner to promote member to staff and records audit', async () => {
            ;(readUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'member-1',
                    globalRole: UserGlobalRole.member
                })
            )
            ;(updateUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'member-1',
                    globalRole: UserGlobalRole.staff
                })
            )

            const res = await editAdminUserRole(ownerOperator, 'member-1', UserGlobalRole.staff)

            expect(res.status).toBe(true)
            expect(res.code).toBe(200)
            expect(updateUser).toHaveBeenCalledWith(
                'member-1',
                expect.objectContaining({ globalRole: UserGlobalRole.staff })
            )
            expect(AuditService.recordAudit).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'user.account.update.success',
                    userId: 'member-1',
                    details: {
                        userId: 'member-1',
                        changes: {
                            globalRole: { former: UserGlobalRole.member, current: UserGlobalRole.staff }
                        }
                    }
                })
            )
        })
    })

    describe('revokeAdminUserSessions', () => {
        it('revokes sessions and introspects for lower-ranked user', async () => {
            ;(readUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'member-1',
                    globalRole: UserGlobalRole.member
                })
            )
            ;(revokeAllSessionsForUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', { revokedCount: 2 })
            )
            ;(revokeAllIntrospectsForUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', { revokedCount: 1 })
            )

            const res = await revokeAdminUserSessions(staffOperator, 'member-1')

            expect(res.status).toBe(true)
            expect(res.code).toBe(200)
            expect(res.data).toEqual({
                sessions: { revokedCount: 2 },
                introspects: { revokedCount: 1 }
            })
        })
    })

    describe('editAdminProfileStatus', () => {
        it('rejects staff modifying owner profile with 403', async () => {
            ;(readProfile as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'prof-1',
                    userId: 'owner-1',
                    status: ProfileStatus.active,
                    statusReason: null
                })
            )
            ;(readUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'owner-1',
                    globalRole: UserGlobalRole.owner
                })
            )

            const res = await editAdminProfileStatus(staffOperator, 'prof-1', ProfileStatus.suspended, 'test')

            expect(res.status).toBe(false)
            expect(res.code).toBe(403)
            expect(editProfile).not.toHaveBeenCalled()
        })

        it('updates profile status and records audit', async () => {
            ;(readProfile as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'prof-1',
                    userId: 'member-1',
                    status: ProfileStatus.active,
                    statusReason: null
                })
            )
            ;(readUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'member-1',
                    globalRole: UserGlobalRole.member
                })
            )
            ;(editProfile as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'prof-1',
                    userId: 'member-1',
                    status: ProfileStatus.banned,
                    statusReason: 'Alt abuse'
                })
            )

            const res = await editAdminProfileStatus(staffOperator, 'prof-1', ProfileStatus.banned, 'Alt abuse')

            expect(res.status).toBe(true)
            expect(res.code).toBe(200)
            expect(editProfile).toHaveBeenCalledWith('prof-1', {
                status: ProfileStatus.banned,
                statusReason: 'Alt abuse'
            })
            expect(AuditService.recordAudit).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'user.profile.update.success',
                    userId: 'member-1',
                    profileId: 'prof-1'
                })
            )
        })
    })

    describe('editAdminApp & removeAdminApp', () => {
        it('rejects invalid scopes with 400', async () => {
            ;(findApp as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'app-1',
                    status: AppStatus.active,
                    isInternal: false,
                    name: 'Test App',
                    description: 'Desc',
                    appIcon: null,
                    appUrl: 'https://example.com',
                    callbackUrls: [],
                    scopes: ['passport:identity:none'],
                    createdByUserId: 'member-1'
                })
            )

            const res = await editAdminApp('app-1', { scopes: ['invalid:scope'] })

            expect(res.status).toBe(false)
            expect(res.code).toBe(400)
            expect(editApp).not.toHaveBeenCalled()
        })

        it('updates app status and isInternal and records audit', async () => {
            const existing = {
                id: 'app-1',
                status: AppStatus.active,
                isInternal: false,
                name: 'Test App',
                description: 'Desc',
                appIcon: null,
                appUrl: 'https://example.com',
                callbackUrls: [],
                scopes: ['passport:identity:none'],
                createdByUserId: 'member-1'
            }
            ;(findApp as jest.Mock)
                .mockResolvedValueOnce(structuredReturn(true, 200, 'ok', existing))
                .mockResolvedValueOnce(
                    structuredReturn(true, 200, 'ok', {
                        ...existing,
                        status: AppStatus.suspended,
                        isInternal: true
                    })
                )
            ;(editApp as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok'))

            const res = await editAdminApp('app-1', {
                status: AppStatus.suspended,
                isInternal: true
            })

            expect(res.status).toBe(true)
            expect(res.code).toBe(200)
            expect(editApp).toHaveBeenCalledWith('app-1', { status: AppStatus.suspended, isInternal: true }, true)
            expect(AuditService.recordAudit).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'user.app.update.success',
                    userId: 'member-1'
                })
            )
        })

        it('deletes app via removeApp', async () => {
            ;(removeApp as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'App deleted successfully'))

            const res = await removeAdminApp('app-1', 'Policy violation')

            expect(res.status).toBe(true)
            expect(res.code).toBe(200)
            expect(removeApp).toHaveBeenCalledWith('app-1')
            expect(res.data).toEqual({ appId: 'app-1', reason: 'Policy violation' })
        })
    })

    describe('findAdminAuditList & findAdminSecurityAuditList', () => {
        it('rejects inverted time range with 400', async () => {
            const from = new Date('2026-12-03T12:00:00Z')
            const to = new Date('2026-12-02T12:00:00Z')

            const auditRes = await findAdminAuditList({ offset: 0, limit: 20, from, to })
            const secRes = await findAdminSecurityAuditList({ offset: 0, limit: 20, from, to })

            expect(auditRes.status).toBe(false)
            expect(auditRes.code).toBe(400)
            expect(secRes.status).toBe(false)
            expect(secRes.code).toBe(400)
            expect(AuditService.listAudits).not.toHaveBeenCalled()
            expect(AuditService.listSecurityAudits).not.toHaveBeenCalled()
        })
    })

    describe('editAdminSiteOption', () => {
        it('rejects mismatched value type with 400', async () => {
            const res = await editAdminSiteOption('site.account.allowRegistrationDirectly', 'yes')

            expect(res.status).toBe(false)
            expect(res.code).toBe(400)
            expect(editSiteOption).not.toHaveBeenCalled()
        })

        it('updates site option when type matches', async () => {
            ;(editSiteOption as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Site option updated successfully', {
                    key: 'site.account.allowRegistrationDirectly',
                    value: false
                })
            )

            const res = await editAdminSiteOption('site.account.allowRegistrationDirectly', false)

            expect(res.status).toBe(true)
            expect(res.code).toBe(200)
            expect(editSiteOption).toHaveBeenCalledWith('site.account.allowRegistrationDirectly', false)
        })
    })
})
