/* eslint-disable @typescript-eslint/no-explicit-any */
import {
    adminDeleteAppHandler,
    adminGetAppDetailHandler,
    adminGetUserDetailHandler,
    adminListAppsHandler,
    adminListAuditsHandler,
    adminListProfilesHandler,
    adminListSecurityAuditsHandler,
    adminListSiteOptionsHandler,
    adminListUsersHandler,
    adminOverviewHandler,
    adminRevokeUserSessionsHandler,
    adminUpdateAppHandler,
    adminUpdateProfileStatusHandler,
    adminUpdateSiteOptionHandler,
    adminUpdateUserRoleHandler,
    adminUpdateUserStatusHandler
} from '@controller/admin.controller'
import { UserGlobalRole } from '@generated/prisma/enums'
import {
    AdminAppDetailResponse,
    AdminAppsListResponse,
    AdminAuditsListResponse,
    AdminDeleteAppResponse,
    AdminOverviewResponse,
    adminOverviewResponseSchema,
    AdminProfilesListResponse,
    AdminRevokeUserSessionsResponse,
    AdminSecurityAuditsListResponse,
    AdminSiteOptionsListResponse,
    AdminUpdateAppResponse,
    AdminUpdateProfileStatusResponse,
    AdminUpdateSiteOptionResponse,
    AdminUpdateUserRoleResponse,
    AdminUpdateUserStatusResponse,
    AdminUserDetailResponse,
    AdminUsersListResponse
} from '@schema/api/admin/response.schema'
import * as adminService from '@service/admin.service'
import { SnakeCaseProps, structuredReturn } from '@util/common.util'

jest.mock('@service/admin.service', () => ({
    adminFindOverview: jest.fn(),
    adminFindUserList: jest.fn(),
    adminFindUserDetail: jest.fn(),
    adminEditUserStatus: jest.fn(),
    adminEditUserRole: jest.fn(),
    adminRevokeUserSessions: jest.fn(),
    adminFindProfileList: jest.fn(),
    adminEditProfileStatus: jest.fn(),
    adminFindAppList: jest.fn(),
    adminFindAppDetail: jest.fn(),
    adminEditApp: jest.fn(),
    adminRemoveApp: jest.fn(),
    adminFindAuditList: jest.fn(),
    adminFindSecurityAuditList: jest.fn(),
    adminFindSiteOptionList: jest.fn(),
    adminEditSiteOption: jest.fn()
}))

jest.mock('@util/logger.util', () => ({
    logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn()
    }
}))

const createMockReply = () => {
    const reply: any = {}
    reply.statusCode = 200
    reply.payload = null
    reply.status = jest.fn((code: number) => {
        reply.statusCode = code
        return reply
    })
    reply.send = jest.fn((data: any) => {
        reply.payload = data
        return reply
    })
    return reply
}

const mockOwnerSession = {
    data: {
        userId: 'owner-uuid-1',
        username: 'owner',
        globalRole: UserGlobalRole.owner,
        isPrimary: true
    }
}

describe('admin.controller', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    // ─── 0. 静态类型契约校验 (Compile-Time Type Contract) ───────────────
    it('verifies admin service return types match API response schemas after snake_case transformation', () => {
        type Check<T extends U, U> = T

        type TOverview = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminFindOverview>>['data']>>,
            AdminOverviewResponse
        >
        type TUsers = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminFindUserList>>['data']>>,
            AdminUsersListResponse
        >
        type TUserDetail = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminFindUserDetail>>['data']>>,
            AdminUserDetailResponse
        >
        type TUserStatus = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminEditUserStatus>>['data']>>,
            AdminUpdateUserStatusResponse
        >
        type TUserRole = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminEditUserRole>>['data']>>,
            AdminUpdateUserRoleResponse
        >
        type TRevokeSessions = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminRevokeUserSessions>>['data']>>,
            AdminRevokeUserSessionsResponse
        >
        type TProfiles = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminFindProfileList>>['data']>>,
            AdminProfilesListResponse
        >
        type TProfileStatus = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminEditProfileStatus>>['data']>>,
            AdminUpdateProfileStatusResponse
        >
        type TApps = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminFindAppList>>['data']>>,
            AdminAppsListResponse
        >
        type TAppDetail = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminFindAppDetail>>['data']>>,
            AdminAppDetailResponse
        >
        type TAppUpdate = Check<
            SnakeCaseProps<Awaited<ReturnType<typeof adminService.adminEditApp>>['data']>,
            AdminUpdateAppResponse | undefined
        >
        type TAppDelete = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminRemoveApp>>['data']>>,
            AdminDeleteAppResponse
        >
        type TAudits = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminFindAuditList>>['data']>>,
            AdminAuditsListResponse
        >
        type TSecAudits = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminFindSecurityAuditList>>['data']>>,
            AdminSecurityAuditsListResponse
        >
        type TSiteOptions = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminFindSiteOptionList>>['data']>>,
            AdminSiteOptionsListResponse
        >
        type TSiteOptionUpdate = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof adminService.adminEditSiteOption>>['data']>>,
            AdminUpdateSiteOptionResponse
        >

        const dummy: [
            TOverview,
            TUsers,
            TUserDetail,
            TUserStatus,
            TUserRole,
            TRevokeSessions,
            TProfiles,
            TProfileStatus,
            TApps,
            TAppDetail,
            TAppUpdate,
            TAppDelete,
            TAudits,
            TSecAudits,
            TSiteOptions,
            TSiteOptionUpdate
        ] = null as any
        expect(dummy).toBeNull()
    })

    it('adminOverviewHandler returns 200 with snake_case payload matching adminOverviewResponseSchema', async () => {
        ;(adminService.adminFindOverview as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', {
                users: { total: 10, byStatus: { active: 9, inactive: 0, suspended: 0, banned: 1 } },
                profiles: { total: 8, byStatus: { active: 8, inactive: 0, suspended: 0, banned: 0 } },
                players: { total: 8 },
                apps: { total: 3, byStatus: { active: 2, inactive: 1, suspended: 0, deleted: 1 } },
                audits: { last24h: 15, securityLast24h: 2 },
                cachedAt: '2026-12-05T10:00:00.000Z'
            })
        )
        const reply = createMockReply()

        await adminOverviewHandler({ url: '/api/v1/admin/overview', method: 'GET', query: {} } as any, reply)

        expect(adminService.adminFindOverview).toHaveBeenCalledWith(false)
        expect(reply.statusCode).toBe(200)
        expect(reply.payload.status).toBe(true)
        expect(adminOverviewResponseSchema.safeParse(reply.payload.data).success).toBe(true)
    })

    it('adminListUsersHandler maps snake_case query params to service filters', async () => {
        ;(adminService.adminFindUserList as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { items: [], total: 0, offset: 0, limit: 20 })
        )
        const reply = createMockReply()

        await adminListUsersHandler(
            {
                url: '/api/v1/admin/users',
                method: 'GET',
                query: { offset: 0, limit: 20, search: 'alice', global_role: 'member', include_deleted: true }
            } as any,
            reply
        )

        expect(adminService.adminFindUserList).toHaveBeenCalledWith({
            offset: 0,
            limit: 20,
            search: 'alice',
            status: undefined,
            globalRole: 'member',
            includeDeleted: true
        })
        expect(reply.statusCode).toBe(200)
    })

    it('adminGetUserDetailHandler forwards userId', async () => {
        ;(adminService.adminFindUserDetail as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { user: { id: 'u1' }, profiles: [], ownedApps: [], authorizedApps: [] })
        )
        const reply = createMockReply()

        await adminGetUserDetailHandler(
            { url: '/api/v1/admin/users/u1', method: 'GET', params: { userId: 'u1' } } as any,
            reply
        )

        expect(adminService.adminFindUserDetail).toHaveBeenCalledWith('u1')
        expect(reply.statusCode).toBe(200)
    })

    it('adminUpdateUserStatusHandler passes operator session and body', async () => {
        ;(adminService.adminEditUserStatus as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { user: { id: 'u1', status: 'banned' } })
        )
        const reply = createMockReply()

        await adminUpdateUserStatusHandler(
            {
                url: '/api/v1/admin/users/u1/status',
                method: 'PATCH',
                session: mockOwnerSession,
                params: { userId: 'u1' },
                body: { status: 'banned', status_reason: 'Spam' }
            } as any,
            reply
        )

        expect(adminService.adminEditUserStatus).toHaveBeenCalledWith(mockOwnerSession.data, 'u1', 'banned', 'Spam')
        expect(reply.statusCode).toBe(200)
    })

    it('adminUpdateUserRoleHandler passes operator session and global_role', async () => {
        ;(adminService.adminEditUserRole as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { user: { id: 'u1', globalRole: 'staff' } })
        )
        const reply = createMockReply()

        await adminUpdateUserRoleHandler(
            {
                url: '/api/v1/admin/users/u1/role',
                method: 'PATCH',
                session: mockOwnerSession,
                params: { userId: 'u1' },
                body: { global_role: 'staff' }
            } as any,
            reply
        )

        expect(adminService.adminEditUserRole).toHaveBeenCalledWith(mockOwnerSession.data, 'u1', 'staff')
        expect(reply.statusCode).toBe(200)
    })

    it('adminRevokeUserSessionsHandler passes operator session and userId', async () => {
        ;(adminService.adminRevokeUserSessions as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { sessions: null, introspects: null })
        )
        const reply = createMockReply()

        await adminRevokeUserSessionsHandler(
            {
                url: '/api/v1/admin/users/u1/revoke-sessions',
                method: 'POST',
                session: mockOwnerSession,
                params: { userId: 'u1' }
            } as any,
            reply
        )

        expect(adminService.adminRevokeUserSessions).toHaveBeenCalledWith(mockOwnerSession.data, 'u1')
        expect(reply.statusCode).toBe(200)
    })

    it('adminListProfilesHandler and adminUpdateProfileStatusHandler forward params', async () => {
        ;(adminService.adminFindProfileList as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { items: [], total: 0, offset: 0, limit: 20 })
        )
        ;(adminService.adminEditProfileStatus as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { profile: { id: 'p1', status: 'suspended' } })
        )

        const listReply = createMockReply()
        await adminListProfilesHandler(
            {
                url: '/api/v1/admin/profiles',
                method: 'GET',
                query: { offset: 0, limit: 20, user_id: 'u1', status: 'active' }
            } as any,
            listReply
        )
        expect(adminService.adminFindProfileList).toHaveBeenCalledWith({
            offset: 0,
            limit: 20,
            userId: 'u1',
            status: 'active',
            search: undefined,
            includeDeleted: undefined
        })

        const updateReply = createMockReply()
        await adminUpdateProfileStatusHandler(
            {
                url: '/api/v1/admin/profiles/p1/status',
                method: 'PATCH',
                session: mockOwnerSession,
                params: { profileId: 'p1' },
                body: { status: 'suspended', status_reason: 'Check' }
            } as any,
            updateReply
        )
        expect(adminService.adminEditProfileStatus).toHaveBeenCalledWith(
            mockOwnerSession.data,
            'p1',
            'suspended',
            'Check'
        )
    })

    it('admin app handlers forward filters, patch, and delete reason', async () => {
        ;(adminService.adminFindAppList as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { items: [], total: 0, offset: 0, limit: 20 })
        )
        ;(adminService.adminFindAppDetail as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { id: 'a1' })
        )
        ;(adminService.adminEditApp as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { id: 'a1', isInternal: true })
        )
        ;(adminService.adminRemoveApp as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { appId: 'a1', reason: 'Abuse' })
        )

        await adminListAppsHandler(
            {
                url: '/api/v1/admin/apps',
                method: 'GET',
                query: { offset: 0, limit: 10, is_internal: true, owner_id: 'u1' }
            } as any,
            createMockReply()
        )
        expect(adminService.adminFindAppList).toHaveBeenCalledWith({
            offset: 0,
            limit: 10,
            search: undefined,
            status: undefined,
            isInternal: true,
            createdByUserId: 'u1',
            includeDeleted: undefined
        })

        await adminGetAppDetailHandler(
            { url: '/api/v1/admin/apps/a1', method: 'GET', params: { appId: 'a1' } } as any,
            createMockReply()
        )
        expect(adminService.adminFindAppDetail).toHaveBeenCalledWith('a1')

        await adminUpdateAppHandler(
            {
                url: '/api/v1/admin/apps/a1',
                method: 'PATCH',
                session: mockOwnerSession,
                params: { appId: 'a1' },
                body: { status: 'suspended', is_internal: true }
            } as any,
            createMockReply()
        )
        expect(adminService.adminEditApp).toHaveBeenCalledWith(
            mockOwnerSession.data,
            'a1',
            expect.objectContaining({ status: 'suspended', isInternal: true })
        )

        await adminDeleteAppHandler(
            {
                url: '/api/v1/admin/apps/a1/delete',
                method: 'POST',
                session: mockOwnerSession,
                params: { appId: 'a1' },
                body: { reason: 'Abuse' }
            } as any,
            createMockReply()
        )
        expect(adminService.adminRemoveApp).toHaveBeenCalledWith(mockOwnerSession.data, 'a1', 'Abuse')
    })

    it('admin audit and site-option handlers forward parameters', async () => {
        ;(adminService.adminFindAuditList as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { items: [], total: 0, offset: 0, limit: 20 })
        )
        ;(adminService.adminFindSecurityAuditList as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { items: [], total: 0, offset: 0, limit: 20 })
        )
        ;(adminService.adminFindSiteOptionList as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'ok', []))
        ;(adminService.adminEditSiteOption as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { key: 'site.brand.title', value: 'MIAOMC' })
        )

        await adminListAuditsHandler(
            {
                url: '/api/v1/admin/audits',
                method: 'GET',
                query: { offset: 0, limit: 20, operator_id: 'owner-1', from: '2026-12-01T00:00:00Z' }
            } as any,
            createMockReply()
        )
        expect(adminService.adminFindAuditList).toHaveBeenCalledWith(
            expect.objectContaining({
                offset: 0,
                limit: 20,
                operatorId: 'owner-1',
                from: new Date('2026-12-01T00:00:00Z')
            })
        )

        await adminListSecurityAuditsHandler(
            {
                url: '/api/v1/admin/security-audits',
                method: 'GET',
                query: { offset: 0, limit: 20, ip_address: '1.2.3.4' }
            } as any,
            createMockReply()
        )
        expect(adminService.adminFindSecurityAuditList).toHaveBeenCalledWith(
            expect.objectContaining({ offset: 0, limit: 20, ipAddress: '1.2.3.4' })
        )

        await adminListSiteOptionsHandler(
            { url: '/api/v1/admin/site-options', method: 'GET' } as any,
            createMockReply()
        )
        expect(adminService.adminFindSiteOptionList).toHaveBeenCalled()

        await adminUpdateSiteOptionHandler(
            {
                url: '/api/v1/admin/site-options/site.brand.title',
                method: 'PUT',
                params: { key: 'site.brand.title' },
                body: { value: 'MIAOMC' }
            } as any,
            createMockReply()
        )
        expect(adminService.adminEditSiteOption).toHaveBeenCalledWith('site.brand.title', 'MIAOMC')
    })
})
