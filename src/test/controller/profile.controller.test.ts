/* eslint-disable @typescript-eslint/no-explicit-any */
import {
    changePrimaryProfileHandler,
    fetchProfileHandler,
    fetchProfileListHandler
} from '@controller/profile.controller'
import * as profileProcessor from '@processor/profile.processor'
import {
    ProfileDetailResponse,
    profileDetailResponseSchema,
    ProfileListResponse,
    profileListResponseSchema,
    ProfileSetPrimaryResponse,
    profileSetPrimaryResponseSchema
} from '@schema/api/profile/response.schema'
import { AuditService } from '@service/audit.service'
import * as profileService from '@service/profile.service'
import { SnakeCaseProps, structuredReturn } from '@util/common.util'

jest.mock('@processor/profile.processor', () => ({
    processProfileFetchList: jest.fn()
}))

jest.mock('@service/profile.service', () => ({
    findProfileWithPlayer: jest.fn(),
    transferPrimaryProfile: jest.fn()
}))

jest.mock('@service/audit.service', () => ({
    AuditService: {
        recordAudit: jest.fn(),
        recordSecurityLog: jest.fn()
    }
}))

jest.mock('@service/passportguard.service', () => ({
    PassportGuard: {
        count: jest.fn()
    }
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

describe('profile.controller response contract test', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    // ─── 0. 静态类型契约校验 (Compile-Time Type Contract) ───────────────
    it('verifies service/processor return types match API response schemas after snake_case transformation', () => {
        type Check<T extends U, U> = T

        type TDetail = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof profileService.findProfileWithPlayer>>['data']>>,
            ProfileDetailResponse
        >
        type TList = Check<
            SnakeCaseProps<
                NonNullable<Awaited<ReturnType<typeof profileProcessor.processProfileFetchList>>['data']>['profiles']
            >,
            ProfileListResponse
        >
        type TSetPrimary = Check<null, ProfileSetPrimaryResponse>

        const dummy: [TDetail, TList, TSetPrimary] = null as any
        expect(dummy).toBeNull()
    })

    // ─── 1. fetchProfileHandler ────────────────────────────────────────
    describe('fetchProfileHandler', () => {
        it('returns 200 and reply.payload.data strictly matches profileDetailResponseSchema', async () => {
            const now = new Date()
            const mockProfile = {
                id: 'prof-uuid-1',
                status: 'active',
                statusReason: null,
                userId: 'user-uuid-1',
                playerId: 'player-uuid-1',
                isPrimary: true,
                createdAt: now,
                updatedAt: now,
                deletedAt: null,
                player: {
                    id: 'player-uuid-1',
                    uuid: '00000000-0000-0000-0000-000000000000',
                    playerName: 'Steve',
                    role: 'member',
                    createdAt: now,
                    updatedAt: now
                }
            }
            ;(profileService.findProfileWithPlayer as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Profile found', mockProfile)
            )

            const req: any = {
                url: '/api/v1/profile/id/prof-uuid-1',
                method: 'GET',
                session: { data: { userId: 'user-uuid-1', isPrimary: true } },
                params: { profile_id: 'prof-uuid-1' }
            }
            const reply = createMockReply()

            await fetchProfileHandler(req, reply)

            expect(reply.payload.status).toBe(true)
            const parsed = profileDetailResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data.id).toBe('prof-uuid-1')
            expect(reply.payload.data.player.player_name).toBe('Steve')
        })

        it('returns 403 when profile does not belong to user', async () => {
            const now = new Date()
            const mockProfile = {
                id: 'prof-uuid-1',
                status: 'active',
                statusReason: null,
                userId: 'other-user-uuid',
                playerId: null,
                isPrimary: false,
                createdAt: now,
                updatedAt: now,
                deletedAt: null
            }
            ;(profileService.findProfileWithPlayer as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Profile found', mockProfile)
            )

            const req: any = {
                url: '/api/v1/profile/id/prof-uuid-1',
                method: 'GET',
                session: { data: { userId: 'user-uuid-1', isPrimary: true } },
                params: { profile_id: 'prof-uuid-1' }
            }
            const reply = createMockReply()

            await fetchProfileHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(403)
            expect(reply.payload.status).toBe(false)
            expect(AuditService.recordSecurityLog).toHaveBeenCalledWith({
                action: 'security.dangerouslyRequest.user.profile.profileThatNotBelongToUser',
                details: { userId: 'user-uuid-1', profileId: 'prof-uuid-1' }
            })
        })
    })

    // ─── 2. fetchProfileListHandler ────────────────────────────────────
    describe('fetchProfileListHandler', () => {
        it('returns 200 and reply.payload.data matches profileListResponseSchema', async () => {
            const now = new Date()
            const mockProfiles = [
                {
                    id: 'prof-uuid-1',
                    status: 'active',
                    statusReason: null,
                    userId: 'user-uuid-1',
                    playerId: 'player-uuid-1',
                    isPrimary: true,
                    createdAt: now,
                    updatedAt: now,
                    deletedAt: null,
                    player: {
                        id: 'player-uuid-1',
                        uuid: '00000000-0000-0000-0000-000000000000',
                        playerName: 'Steve',
                        role: 'member',
                        createdAt: now,
                        updatedAt: now
                    }
                }
            ]
            ;(profileProcessor.processProfileFetchList as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Profile list fetched successfully', {
                    isPrimary: true,
                    profiles: mockProfiles
                })
            )

            const req: any = {
                url: '/api/v1/profile/list',
                method: 'GET',
                session: { data: { userId: 'user-uuid-1', isPrimary: true } }
            }
            const reply = createMockReply()

            await fetchProfileListHandler(req, reply)

            expect(reply.payload.status).toBe(true)
            const parsed = profileListResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data[0].id).toBe('prof-uuid-1')
        })
    })

    // ─── 3. changePrimaryProfileHandler ────────────────────────────────
    describe('changePrimaryProfileHandler', () => {
        it('returns 200 with null data and matches profileSetPrimaryResponseSchema', async () => {
            ;(profileService.transferPrimaryProfile as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Primary profile changed successfully')
            )

            const req: any = {
                url: '/api/v1/profile/set-primary',
                method: 'PATCH',
                session: { data: { userId: 'user-uuid-1', isPrimary: true } },
                body: { profile_id: 'prof-uuid-2' }
            }
            const reply = createMockReply()

            await changePrimaryProfileHandler(req, reply)

            expect(reply.payload.status).toBe(true)
            const parsed = profileSetPrimaryResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toBeNull()
        })
    })
})
