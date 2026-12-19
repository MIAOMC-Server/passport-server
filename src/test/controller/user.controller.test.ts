/* eslint-disable @typescript-eslint/no-explicit-any */
import {
    fetchCurrentProfileHandler,
    listUserActivitiesHandler,
    listUserAuthorizedAppsHandler,
    revokeUserAuthorizedAppHandler,
    updateUserHandler
} from '@controller/user.controller'
import * as userProcessor from '@processor/user.processor'
import {
    UserActivitiesResponse,
    userActivitiesResponseSchema,
    UserAuthorizedAppsResponse,
    userAuthorizedAppsResponseSchema,
    UserMeResponse,
    userMeResponseSchema,
    UserRevokeAuthorizedAppResponse,
    userRevokeAuthorizedAppResponseSchema,
    UserSettingsResponse,
    userSettingsResponseSchema
} from '@schema/api/user/response.schema'
import { SnakeCaseProps, structuredReturn } from '@util/common.util'

jest.mock('@processor/user.processor', () => ({
    processReadCurrent: jest.fn(),
    processUserUpdate: jest.fn(),
    processReadUserAuthorizations: jest.fn(),
    processUserRevokeAuthorizedApp: jest.fn(),
    processReadUserActivities: jest.fn()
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

describe('user.controller response contract test', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    // ─── 0. 静态类型契约校验 (Compile-Time Type Contract) ───────────────
    it('verifies processor return types match API response schemas after snake_case transformation', () => {
        type Check<T extends U, U> = T

        type TMe = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof userProcessor.processReadCurrent>>['data']>>,
            UserMeResponse
        >
        type TUpdate = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof userProcessor.processUserUpdate>>['data']>>,
            UserSettingsResponse
        >
        type TAuthorizations = Check<
            SnakeCaseProps<
                NonNullable<Awaited<ReturnType<typeof userProcessor.processReadUserAuthorizations>>['data']>
            >,
            UserAuthorizedAppsResponse
        >
        type TRevoke = Check<
            SnakeCaseProps<
                NonNullable<Awaited<ReturnType<typeof userProcessor.processUserRevokeAuthorizedApp>>['data']>
            >,
            UserRevokeAuthorizedAppResponse
        >
        type TActivities = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof userProcessor.processReadUserActivities>>['data']>>,
            UserActivitiesResponse
        >

        const dummy: [TMe, TUpdate, TAuthorizations, TRevoke, TActivities] = null as any
        expect(dummy).toBeNull()
    })

    // ─── 1. fetchCurrentProfileHandler ─────────────────────────────────
    describe('fetchCurrentProfileHandler', () => {
        it('returns 200 and matches userMeResponseSchema for primary session', async () => {
            const now = new Date()
            const mockData = {
                isPrimary: true as const,
                user: {
                    id: 'user-uuid-1',
                    status: 'active',
                    statusReason: null,
                    globalRole: 'user',
                    email: 'steve@example.com',
                    username: 'Steve',
                    displayName: 'Steve Player',
                    lastLoginAt: now,
                    createdAt: now
                },
                profiles: [
                    {
                        id: 'prof-uuid-1',
                        status: 'active',
                        statusReason: null,
                        userId: 'user-uuid-1',
                        playerId: 'player-uuid-1',
                        isPrimary: true,
                        createdAt: now,
                        player: {
                            id: 'player-uuid-1',
                            uuid: '00000000-0000-0000-0000-000000000000',
                            playerName: 'Steve',
                            role: 'member',
                            createdAt: now,
                            updatedAt: now
                        }
                    }
                ],
                session: null
            }
            ;(userProcessor.processReadCurrent as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Current profile fetched successfully', mockData)
            )

            const req: any = {
                url: '/api/v1/user/me',
                method: 'GET',
                session: { data: { userId: 'user-uuid-1', isPrimary: true } }
            }
            const reply = createMockReply()

            await fetchCurrentProfileHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = userMeResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data.is_primary).toBe(true)
            expect(reply.payload.data.user.id).toBe('user-uuid-1')
        })
    })

    // ─── 2. updateUserHandler ──────────────────────────────────────────
    describe('updateUserHandler', () => {
        it('returns 200 with updated: true and matches userSettingsResponseSchema', async () => {
            ;(userProcessor.processUserUpdate as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'User updated successfully', { updated: true })
            )

            const req: any = {
                url: '/api/v1/user/settings',
                method: 'PATCH',
                session: { data: { userId: 'user-uuid-1', isPrimary: true } },
                body: { updates: { display_name: 'New Name' } }
            }
            const reply = createMockReply()

            await updateUserHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = userSettingsResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({ updated: true })
        })

        it('returns 202 with sent_otp: true and matches userSettingsResponseSchema', async () => {
            ;(userProcessor.processUserUpdate as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 202, 'OTP sent', { sentOTP: true })
            )

            const req: any = {
                url: '/api/v1/user/settings',
                method: 'PATCH',
                session: { data: { userId: 'user-uuid-1', isPrimary: true } },
                body: { updates: { email: 'new@example.com' } }
            }
            const reply = createMockReply()

            await updateUserHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(202)
            expect(reply.payload.status).toBe(true)

            const parsed = userSettingsResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({ sent_otp: true })
        })

        it('returns 400 when invalid or multiple update fields are provided', async () => {
            const req: any = {
                url: '/api/v1/user/settings',
                method: 'PATCH',
                session: { data: { userId: 'user-uuid-1', isPrimary: true } },
                body: { updates: { email: 'a@b.com', password: 'new' } }
            }
            const reply = createMockReply()

            await updateUserHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(400)
            expect(reply.payload.status).toBe(false)
        })
    })

    // ─── 3. listUserAuthorizedAppsHandler ──────────────────────────────
    describe('listUserAuthorizedAppsHandler', () => {
        it('returns 200 and reply.payload.data matches userAuthorizedAppsResponseSchema', async () => {
            const now = new Date()
            const mockAuthorizations = [
                {
                    subjectType: 'user' as const,
                    subjectId: 'user-uuid-1',
                    user: {
                        id: 'user-uuid-1',
                        status: 'active',
                        username: 'Steve',
                        globalRole: 'user'
                    },
                    authorizedApps: [
                        {
                            id: 'app-uuid-1',
                            name: 'Test App',
                            description: 'Description',
                            appIcon: null,
                            appUrl: null,
                            authorizedAt: now
                        }
                    ]
                }
            ]
            ;(userProcessor.processReadUserAuthorizations as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'User authorized apps fetched successfully', mockAuthorizations)
            )

            const req: any = {
                url: '/api/v1/user/me/authorization',
                method: 'GET',
                session: { data: { userId: 'user-uuid-1', isPrimary: true } }
            }
            const reply = createMockReply()

            await listUserAuthorizedAppsHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = userAuthorizedAppsResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data[0].subject_type).toBe('user')
            expect(reply.payload.data[0].authorized_apps[0].id).toBe('app-uuid-1')
        })
    })

    // ─── 4. revokeUserAuthorizedAppHandler ─────────────────────────────
    describe('revokeUserAuthorizedAppHandler', () => {
        it('returns 200 and reply.payload.data strictly matches userRevokeAuthorizedAppResponseSchema', async () => {
            const mockData = {
                revoked: true,
                isRecordExist: true
            }
            ;(userProcessor.processUserRevokeAuthorizedApp as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Authorization revoked successfully', mockData)
            )

            const req: any = {
                url: '/api/v1/user/me/authorization/revoke',
                method: 'POST',
                session: { data: { userId: 'user-uuid-1', isPrimary: true } },
                body: { subject_type: 'user', subject_id: 'user-uuid-1', app_id: 'app-uuid-1' }
            }
            const reply = createMockReply()

            await revokeUserAuthorizedAppHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = userRevokeAuthorizedAppResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({
                revoked: true,
                is_record_exist: true
            })
        })
    })

    // ─── 5. listUserActivitiesHandler ──────────────────────────────────
    describe('listUserActivitiesHandler', () => {
        it('returns 200 and reply.payload.data strictly matches userActivitiesResponseSchema', async () => {
            const now = new Date('2026-12-19T12:00:00.000Z')
            const mockData = {
                items: [
                    {
                        id: 10,
                        category: 'auth' as const,
                        action: 'user.account.login.success' as const,
                        method: 'password' as const,
                        timestamp: now,
                        ipAddress: '1.2.3.4',
                        userAgent: 'Mozilla/5.0',
                        profile: null
                    },
                    {
                        id: 9,
                        category: 'auth' as const,
                        action: 'user.verifier.login.success' as const,
                        method: 'verifier' as const,
                        timestamp: now,
                        ipAddress: '5.6.7.8',
                        userAgent: 'Mozilla/5.0',
                        profile: {
                            id: 'prof-1',
                            playerName: 'Steve',
                            playerUuid: 'player-uuid-1'
                        }
                    }
                ],
                total: 2,
                offset: 0,
                limit: 20
            }
            ;(userProcessor.processReadUserActivities as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'User activities fetched successfully', mockData)
            )

            const req: any = {
                url: '/api/v1/user/me/activities',
                method: 'GET',
                session: { data: { userId: 'user-uuid-1', isPrimary: true } },
                query: {
                    offset: 0,
                    limit: 20,
                    from: '2026-12-01T00:00:00.000Z',
                    to: '2026-12-19T23:59:59.000Z'
                }
            }
            const reply = createMockReply()

            await listUserActivitiesHandler(req, reply)

            expect(userProcessor.processReadUserActivities).toHaveBeenCalledWith('user-uuid-1', {
                offset: 0,
                limit: 20,
                from: new Date('2026-12-01T00:00:00.000Z'),
                to: new Date('2026-12-19T23:59:59.000Z')
            })
            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = userActivitiesResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data.items[1]).toEqual({
                id: 9,
                category: 'auth',
                action: 'user.verifier.login.success',
                method: 'verifier',
                timestamp: now,
                ip_address: '5.6.7.8',
                user_agent: 'Mozilla/5.0',
                profile: {
                    id: 'prof-1',
                    player_name: 'Steve',
                    player_uuid: 'player-uuid-1'
                }
            })
        })
    })
})
