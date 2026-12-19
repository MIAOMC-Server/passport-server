import { AppStatus, ProfileStatus, UserGlobalRole, UserStatus } from '@generated/prisma/enums'
import { readAdminOverviewStats } from '@repo/admin.repo'
import { cache } from '@repo/cache.repo'
import { readProfile, readProfileDetail } from '@repo/profile.repo'
import { readUser, updateUser } from '@repo/user.repo'
import {
    adminEditApp,
    adminEditProfileStatus,
    adminEditSiteOption,
    adminEditUserRole,
    adminEditUserStatus,
    adminFindAuditList,
    adminFindOverview,
    adminFindProfileDetail,
    adminFindSecurityAuditList,
    adminRemoveApp,
    adminRevokeUserSessions
} from '@service/admin.service'
import { editApp, findApp, findProfileAuthorizedList, removeApp } from '@service/app.service'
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
    readProfile: jest.fn(),
    readProfileDetail: jest.fn()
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
    findProfileAuthorizedList: jest.fn(),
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

    describe('adminFindOverview', () => {
        it('returns cached overview without querying DB when cache hits', async () => {
            const cachedPayload = { users: { total: 5 }, cachedAt: '2026-12-03T07:00:00.000Z' }
            ;(cache.readCache as jest.Mock).mockResolvedValue(cachedPayload)

            const res = await adminFindOverview()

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

            const res = await adminFindOverview()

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

            const res = await adminFindOverview(true)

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

    describe('adminEditUserStatus', () => {
        it('rejects operating on own account with 403', async () => {
            ;(readUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'staff-1',
                    status: UserStatus.active,
                    statusReason: null,
                    globalRole: UserGlobalRole.staff
                })
            )

            const res = await adminEditUserStatus(staffOperator, 'staff-1', UserStatus.banned, 'self')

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

            const res = await adminEditUserStatus(staffOperator, 'owner-1', UserStatus.banned, 'nope')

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

            const res = await adminEditUserStatus(staffOperator, 'member-1', UserStatus.banned, 'Cheating')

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

        it('reports revoked.sessions as false when partial revocation failures occur', async () => {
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
                    statusReason: 'Partial fail test',
                    globalRole: UserGlobalRole.member
                })
            )
            ;(revokeAllSessionsForUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', { revoked: 1, failed: 1 })
            )
            ;(revokeAllIntrospectsForUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', { revoked: 2, failed: 0 })
            )

            const res = await adminEditUserStatus(staffOperator, 'member-1', UserStatus.banned, 'Partial fail test')

            expect(res.status).toBe(true)
            expect(res.data?.revoked).toEqual({ sessions: false, introspects: true })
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

            const res = await adminEditUserStatus(staffOperator, 'member-1', UserStatus.active)

            expect(res.status).toBe(true)
            expect(updateUser).toHaveBeenCalledWith(
                'member-1',
                expect.objectContaining({ status: UserStatus.active, statusReason: null })
            )
            expect(revokeAllSessionsForUser).not.toHaveBeenCalled()
            expect(revokeAllIntrospectsForUser).not.toHaveBeenCalled()
        })
    })

    describe('adminEditUserRole', () => {
        it('rejects non-owner operators with 403', async () => {
            const res = await adminEditUserRole(staffOperator, 'member-1', UserGlobalRole.moderator)

            expect(res.status).toBe(false)
            expect(res.code).toBe(403)
            expect(readUser).not.toHaveBeenCalled()
        })

        it('rejects promoting a user to owner via admin API with 403', async () => {
            const res = await adminEditUserRole(ownerOperator, 'member-1', UserGlobalRole.owner)

            expect(res.status).toBe(false)
            expect(res.code).toBe(403)
            expect(readUser).not.toHaveBeenCalled()
            expect(updateUser).not.toHaveBeenCalled()
        })

        it('allows owner to promote member to staff, records audit, and revokes sessions + introspects', async () => {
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
            ;(revokeAllSessionsForUser as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok'))
            ;(revokeAllIntrospectsForUser as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok'))

            const res = await adminEditUserRole(ownerOperator, 'member-1', UserGlobalRole.staff)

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
            expect(revokeAllSessionsForUser).toHaveBeenCalledWith('member-1')
            expect(revokeAllIntrospectsForUser).toHaveBeenCalledWith('member-1')
            expect(res.data?.revoked).toEqual({ sessions: true, introspects: true })
        })
    })

    describe('adminRevokeUserSessions', () => {
        it('revokes sessions before introspects (sequentially) to avoid duplicate cascade and audit', async () => {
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

            await adminRevokeUserSessions(staffOperator, 'member-1')

            const sessionOrder = (revokeAllSessionsForUser as jest.Mock).mock.invocationCallOrder[0]
            const introspectOrder = (revokeAllIntrospectsForUser as jest.Mock).mock.invocationCallOrder[0]
            expect(sessionOrder).toBeLessThan(introspectOrder)
        })

        it('does not start revoking introspects until the session revoke has resolved', async () => {
            ;(readUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'member-1',
                    globalRole: UserGlobalRole.member
                })
            )

            let resolveSessions: (value: unknown) => void = () => undefined
            ;(revokeAllSessionsForUser as jest.Mock).mockReturnValue(
                new Promise((resolve) => {
                    resolveSessions = resolve
                })
            )
            ;(revokeAllIntrospectsForUser as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok'))

            const pending = adminRevokeUserSessions(staffOperator, 'member-1')
            await new Promise((resolve) => setImmediate(resolve))

            expect(revokeAllSessionsForUser).toHaveBeenCalledTimes(1)
            expect(revokeAllIntrospectsForUser).not.toHaveBeenCalled()

            resolveSessions(structuredReturn(true, 200, 'ok'))
            await pending

            expect(revokeAllIntrospectsForUser).toHaveBeenCalledTimes(1)
        })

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

            const res = await adminRevokeUserSessions(staffOperator, 'member-1')

            expect(res.status).toBe(true)
            expect(res.code).toBe(200)
            expect(res.data).toEqual({
                sessions: { revokedCount: 2 },
                introspects: { revokedCount: 1 }
            })
        })
    })

    describe('adminFindProfileDetail', () => {
        it('returns 404 when profile does not exist and does not query authorized apps', async () => {
            ;(readProfileDetail as jest.Mock).mockResolvedValue(structuredReturn(true, 404, 'Profile not found', null))

            const res = await adminFindProfileDetail('missing-prof')

            expect(res.status).toBe(false)
            expect(res.code).toBe(404)
            expect(findProfileAuthorizedList).not.toHaveBeenCalled()
        })

        it('returns profile detail along with authorized apps', async () => {
            const mockProfile = {
                id: 'prof-1',
                userId: 'member-1',
                status: ProfileStatus.active,
                player: { id: 'player-1', uuid: 'uuid-1', playerName: 'Steve' },
                user: { id: 'member-1', username: 'alice', email: 'alice@example.com' }
            }
            const mockAuthorizedApps = [
                {
                    profileId: 'prof-1',
                    appId: 'app-1',
                    createdAt: new Date('2026-12-07T00:00:00.000Z'),
                    app: { id: 'app-1', name: 'Test App', description: null, appIcon: null, appUrl: null }
                }
            ]
            ;(readProfileDetail as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok', mockProfile))
            ;(findProfileAuthorizedList as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', mockAuthorizedApps)
            )

            const res = await adminFindProfileDetail('prof-1')

            expect(res.status).toBe(true)
            expect(res.code).toBe(200)
            expect(findProfileAuthorizedList).toHaveBeenCalledWith(false, 'prof-1')
            expect(res.data).toEqual({
                profile: mockProfile,
                authorizedApps: mockAuthorizedApps
            })
        })

        it('falls back to empty authorizedApps when authorized list lookup fails', async () => {
            const mockProfile = { id: 'prof-1', userId: 'member-1', status: ProfileStatus.active }
            ;(readProfileDetail as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok', mockProfile))
            ;(findProfileAuthorizedList as jest.Mock).mockResolvedValue(structuredReturn(false, 500, 'db error'))

            const res = await adminFindProfileDetail('prof-1')

            expect(res.status).toBe(true)
            expect(res.code).toBe(200)
            expect(res.data).toEqual({
                profile: mockProfile,
                authorizedApps: []
            })
        })
    })

    describe('adminEditProfileStatus', () => {
        it('fails closed with 404 when profile owner cannot be found', async () => {
            ;(readProfile as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'prof-1',
                    userId: 'missing-user',
                    status: ProfileStatus.active,
                    statusReason: null
                })
            )
            ;(readUser as jest.Mock).mockResolvedValue(structuredReturn(true, 404, 'User not found', null))

            const res = await adminEditProfileStatus(staffOperator, 'prof-1', ProfileStatus.banned, 'orphan')

            expect(res.status).toBe(false)
            expect(res.code).toBe(404)
            expect(editProfile).not.toHaveBeenCalled()
        })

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

            const res = await adminEditProfileStatus(staffOperator, 'prof-1', ProfileStatus.suspended, 'test')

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

            const res = await adminEditProfileStatus(staffOperator, 'prof-1', ProfileStatus.banned, 'Alt abuse')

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

    describe('adminEditApp & adminRemoveApp', () => {
        const baseApp = {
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

        const mockMemberOwner = () => {
            ;(readUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', {
                    id: 'member-1',
                    globalRole: UserGlobalRole.member
                })
            )
        }

        it('rejects staff editing an app owned by owner with 403', async () => {
            ;(findApp as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', { ...baseApp, createdByUserId: 'owner-1' })
            )
            ;(readUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', { id: 'owner-1', globalRole: UserGlobalRole.owner })
            )

            const res = await adminEditApp(staffOperator, 'app-1', { callbackUrls: ['https://evil.example.com'] })

            expect(res.status).toBe(false)
            expect(res.code).toBe(403)
            expect(editApp).not.toHaveBeenCalled()
        })

        it('rejects staff modifying isInternal flag or an internal app with 403', async () => {
            ;(findApp as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok', baseApp))

            const resToggle = await adminEditApp(staffOperator, 'app-1', { isInternal: true })
            expect(resToggle.status).toBe(false)
            expect(resToggle.code).toBe(403)
            ;(findApp as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'ok', { ...baseApp, isInternal: true })
            )

            const resInternal = await adminRemoveApp(staffOperator, 'app-1', 'nope')
            expect(resInternal.status).toBe(false)
            expect(resInternal.code).toBe(403)
            expect(removeApp).not.toHaveBeenCalled()
        })

        it('rejects invalid scopes with 400', async () => {
            ;(findApp as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok', baseApp))
            mockMemberOwner()

            const res = await adminEditApp(staffOperator, 'app-1', { scopes: ['invalid:scope'] })

            expect(res.status).toBe(false)
            expect(res.code).toBe(400)
            expect(editApp).not.toHaveBeenCalled()
        })

        it('rejects invalid callbackUrls with 400', async () => {
            ;(findApp as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok', baseApp))
            mockMemberOwner()

            const res = await adminEditApp(staffOperator, 'app-1', { callbackUrls: ['not-a-valid-url'] })

            expect(res.status).toBe(false)
            expect(res.code).toBe(400)
            expect(editApp).not.toHaveBeenCalled()
        })

        it('updates app scopes and delegates consent revocation to editApp', async () => {
            ;(findApp as jest.Mock)
                .mockResolvedValueOnce(structuredReturn(true, 200, 'ok', baseApp))
                .mockResolvedValueOnce(
                    structuredReturn(true, 200, 'ok', {
                        ...baseApp,
                        scopes: ['passport:identity:basic']
                    })
                )
            mockMemberOwner()
            ;(editApp as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok'))

            const res = await adminEditApp(staffOperator, 'app-1', { scopes: ['passport:identity:basic'] })

            expect(res.status).toBe(true)
            expect(editApp).toHaveBeenCalledWith('app-1', { scopes: ['passport:identity:basic'] }, true)
        })

        it('allows owner to update app status and isInternal and records audit', async () => {
            ;(findApp as jest.Mock)
                .mockResolvedValueOnce(structuredReturn(true, 200, 'ok', baseApp))
                .mockResolvedValueOnce(
                    structuredReturn(true, 200, 'ok', {
                        ...baseApp,
                        status: AppStatus.suspended,
                        isInternal: true
                    })
                )
            ;(editApp as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok'))

            const res = await adminEditApp(ownerOperator, 'app-1', {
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

        it('passes admin deletion reason to removeApp for accurate audit logging', async () => {
            ;(findApp as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok', baseApp))
            mockMemberOwner()
            ;(removeApp as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'App deleted successfully'))

            const res = await adminRemoveApp(staffOperator, 'app-1', 'Policy violation')

            expect(res.status).toBe(true)
            expect(res.code).toBe(200)
            expect(removeApp).toHaveBeenCalledWith('app-1', 'Policy violation')
            expect(res.data).toEqual({ appId: 'app-1', reason: 'Policy violation' })
        })

        it('uses default admin deletion reason when none is provided', async () => {
            ;(findApp as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok', baseApp))
            mockMemberOwner()
            ;(removeApp as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'App deleted successfully'))

            const res = await adminRemoveApp(staffOperator, 'app-1')

            expect(res.status).toBe(true)
            expect(removeApp).toHaveBeenCalledWith('app-1', 'Admin forced app deletion')
            expect(res.data).toEqual({ appId: 'app-1', reason: 'Admin forced app deletion' })
        })
    })

    describe('adminFindAuditList & adminFindSecurityAuditList', () => {
        it('rejects inverted time range with 400', async () => {
            const from = new Date('2026-12-03T12:00:00Z')
            const to = new Date('2026-12-02T12:00:00Z')

            const auditRes = await adminFindAuditList({ offset: 0, limit: 20, from, to })
            const secRes = await adminFindSecurityAuditList({ offset: 0, limit: 20, from, to })

            expect(auditRes.status).toBe(false)
            expect(auditRes.code).toBe(400)
            expect(secRes.status).toBe(false)
            expect(secRes.code).toBe(400)
            expect(AuditService.listAudits).not.toHaveBeenCalled()
            expect(AuditService.listSecurityAudits).not.toHaveBeenCalled()
        })
    })

    describe('adminEditSiteOption', () => {
        it('rejects mismatched value type with 400', async () => {
            const res = await adminEditSiteOption('site.account.allowRegistrationDirectly', 'yes')

            expect(res.status).toBe(false)
            expect(res.code).toBe(400)
            expect(editSiteOption).not.toHaveBeenCalled()
        })

        it('rejects non-http(s) URL for site.brand.logoUrl with 400', async () => {
            const res = await adminEditSiteOption('site.brand.logoUrl', 'javascript:alert(1)')

            expect(res.status).toBe(false)
            expect(res.code).toBe(400)
            expect(editSiteOption).not.toHaveBeenCalled()
        })

        it('accepts valid https URL or empty string for site.brand.logoUrl', async () => {
            ;(editSiteOption as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Site option updated successfully', {
                    key: 'site.brand.logoUrl',
                    value: 'https://cdn.miaomc.cn/logo.png'
                })
            )

            const resUrl = await adminEditSiteOption('site.brand.logoUrl', 'https://cdn.miaomc.cn/logo.png')
            expect(resUrl.status).toBe(true)

            const resEmpty = await adminEditSiteOption('site.brand.logoUrl', '')
            expect(resEmpty.status).toBe(true)
        })

        it('updates site option when type and format match', async () => {
            ;(editSiteOption as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Site option updated successfully', {
                    key: 'site.account.allowRegistrationDirectly',
                    value: false
                })
            )

            const res = await adminEditSiteOption('site.account.allowRegistrationDirectly', false)

            expect(res.status).toBe(true)
            expect(res.code).toBe(200)
            expect(editSiteOption).toHaveBeenCalledWith('site.account.allowRegistrationDirectly', false)
        })

        it('rejects overly long values for site.landing.* options with 400', async () => {
            const badSubtitle = await adminEditSiteOption('site.landing.heroSubtitle', 'a'.repeat(101))
            expect(badSubtitle.status).toBe(false)
            expect(badSubtitle.code).toBe(400)

            const badTitle = await adminEditSiteOption('site.landing.heroTitle', 'b'.repeat(101))
            expect(badTitle.status).toBe(false)
            expect(badTitle.code).toBe(400)

            const badDesc = await adminEditSiteOption('site.landing.heroDescription', 'c'.repeat(501))
            expect(badDesc.status).toBe(false)
            expect(badDesc.code).toBe(400)

            expect(editSiteOption).not.toHaveBeenCalled()
        })
    })
})
