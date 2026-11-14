/* eslint-disable @typescript-eslint/no-explicit-any */
import {
    appDeleteHandler,
    appEditHandler,
    appRotateSecretHandler,
    appTransferHandler,
    createAppHandler,
    listAppHandler,
    readAppHandler
} from '@controller/app.controller'
import * as appProcessor from '@processor/app.processor'
import {
    AppCreateResponse,
    appCreateResponseSchema,
    AppDeleteResponse,
    appDeleteResponseSchema,
    AppEditResponse,
    appEditResponseSchema,
    AppListResponse,
    appListResponseSchema,
    AppReadResponse,
    appReadResponseSchema,
    AppRotateSecretResponse,
    appRotateSecretResponseSchema,
    AppTransferResponse,
    appTransferResponseSchema
} from '@schema/api/app/response.schema'
import * as appService from '@service/app.service'
import { AppIdentityScopeHelper } from '@util/appScopeHelper.util'
import { SnakeCaseProps, structuredReturn } from '@util/common.util'

jest.mock('@processor/app.processor', () => ({
    processAppCreate: jest.fn(),
    processAppTransfer: jest.fn(),
    processAppDelete: jest.fn()
}))

jest.mock('@service/app.service', () => ({
    findAppListByUser: jest.fn(),
    isAppBelongToUser: jest.fn(),
    editApp: jest.fn(),
    rotateAppSecret: jest.fn(),
    findApp: jest.fn()
}))

jest.mock('@util/appScopeHelper.util', () => ({
    AppIdentityScopeHelper: {
        verify: jest.fn()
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

describe('app.controller response contract test', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    // ─── 0. 静态类型契约校验 (Compile-Time Type Contract) ───────────────
    it('verifies all processor/service return types match API response schemas after snake_case transformation', () => {
        type Check<T extends U, U> = T

        type TCreate = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof appProcessor.processAppCreate>>['data']>>,
            AppCreateResponse
        >
        type TList = Check<
            SnakeCaseProps<{
                apps: NonNullable<Awaited<ReturnType<typeof appService.findAppListByUser>>['data']>
            }>,
            AppListResponse
        >
        type TRead = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof appService.findApp>>['data']>>,
            AppReadResponse
        >
        type TRotate = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof appService.rotateAppSecret>>['data']>>,
            AppRotateSecretResponse
        >
        type TDelete = Check<
            SnakeCaseProps<Awaited<ReturnType<typeof appProcessor.processAppDelete>>['data']>,
            AppDeleteResponse
        >
        type TEdit = Check<Awaited<ReturnType<typeof appService.editApp>>['data'], AppEditResponse>
        type TTransfer = Check<null, AppTransferResponse>

        const dummy: [TCreate, TList, TRead, TRotate, TDelete, TEdit, TTransfer] = null as any
        expect(dummy).toBeNull()
    })

    // ─── 1. createAppHandler ───────────────────────────────────────────
    describe('createAppHandler', () => {
        it('returns 201 and reply.payload.data strictly matches appCreateResponseSchema', async () => {
            ;(AppIdentityScopeHelper.verify as jest.Mock).mockReturnValue(true)
            const mockData = {
                appId: 'app-uuid-1',
                secret: 'secret-hex-token'
            }
            ;(appProcessor.processAppCreate as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 201, 'App created successfully', mockData)
            )

            const req: any = {
                url: '/api/v1/app/create',
                method: 'POST',
                session: { data: { userId: 'user-1' } },
                body: {
                    name: 'Test App',
                    url: 'https://example.com',
                    description: 'Test description',
                    scopes: ['passport:identity:basic']
                }
            }
            const reply = createMockReply()

            await createAppHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(201)
            expect(reply.payload.status).toBe(true)

            const parsed = appCreateResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({
                app_id: 'app-uuid-1',
                secret: 'secret-hex-token'
            })
        })

        it('returns 400 when required fields are missing', async () => {
            const req: any = {
                url: '/api/v1/app/create',
                method: 'POST',
                session: { data: { userId: 'user-1' } },
                body: { name: 'Test App' }
            }
            const reply = createMockReply()

            await createAppHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(400)
            expect(reply.payload.status).toBe(false)
        })
    })

    // ─── 2. listAppHandler ─────────────────────────────────────────────
    describe('listAppHandler', () => {
        it('returns 200 and reply.payload.data strictly matches appListResponseSchema', async () => {
            const now = new Date()
            const mockApps = [
                {
                    id: 'app-1',
                    name: 'Test App',
                    description: 'Description',
                    appIcon: 'https://example.com/icon.png',
                    appUrl: 'https://example.com',
                    callbackUrls: ['https://example.com/callback'],
                    status: 'active',
                    subjectType: 'user',
                    pairwise: true,
                    scopes: ['passport:identity:basic'],
                    isInternal: false,
                    createdAt: now,
                    updatedAt: now,
                    deletedAt: null,
                    createdByUserId: 'user-1'
                }
            ]
            ;(appService.findAppListByUser as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Apps listed successfully', mockApps)
            )

            const req: any = {
                url: '/api/v1/app/list',
                method: 'GET',
                session: { data: { userId: 'user-1' } }
            }
            const reply = createMockReply()

            await listAppHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = appListResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data.apps[0].id).toBe('app-1')
            expect(reply.payload.data.apps[0].app_icon).toBe('https://example.com/icon.png')
            expect(reply.payload.data.apps[0].callback_urls).toEqual(['https://example.com/callback'])
        })
    })

    // ─── 3. readAppHandler ─────────────────────────────────────────────
    describe('readAppHandler', () => {
        it('returns 200 and reply.payload.data strictly matches appReadResponseSchema', async () => {
            const now = new Date()
            const mockApp = {
                id: 'app-1',
                name: 'Test App',
                description: 'Description',
                appIcon: null,
                appUrl: null,
                callbackUrls: [],
                status: 'active',
                subjectType: 'user',
                pairwise: false,
                scopes: ['passport:identity:basic'],
                isInternal: false,
                createdAt: now,
                updatedAt: now,
                deletedAt: null,
                createdByUserId: 'user-1'
            }
            ;(appService.isAppBelongToUser as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { isBelongToUser: true })
            )
            ;(appService.findApp as jest.Mock).mockResolvedValueOnce(structuredReturn(true, 200, 'App found', mockApp))

            const req: any = {
                url: '/api/v1/app/app-1',
                method: 'GET',
                session: { data: { userId: 'user-1' } },
                params: { appId: 'app-1' }
            }
            const reply = createMockReply()

            await readAppHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = appReadResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data.id).toBe('app-1')
        })

        it('returns 403 when user does not own the app', async () => {
            ;(appService.isAppBelongToUser as jest.Mock).mockResolvedValueOnce(
                structuredReturn(false, 403, 'App does not belong to user', { isBelongToUser: false })
            )

            const req: any = {
                url: '/api/v1/app/app-1',
                method: 'GET',
                session: { data: { userId: 'user-1' } },
                params: { appId: 'app-1' }
            }
            const reply = createMockReply()

            await readAppHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(403)
            expect(reply.payload.status).toBe(false)
        })
    })

    // ─── 4. appRotateSecretHandler ─────────────────────────────────────
    describe('appRotateSecretHandler', () => {
        it('returns 200 and reply.payload.data strictly matches appRotateSecretResponseSchema', async () => {
            ;(appService.isAppBelongToUser as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { isBelongToUser: true })
            )
            ;(appService.rotateAppSecret as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'App secret rotated successfully', {
                    appId: 'app-1',
                    newSecret: 'new-secret-123'
                })
            )

            const req: any = {
                url: '/api/v1/app/app-1/rotate-secret',
                method: 'POST',
                session: { data: { userId: 'user-1' } },
                params: { appId: 'app-1' }
            }
            const reply = createMockReply()

            await appRotateSecretHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = appRotateSecretResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({
                app_id: 'app-1',
                new_secret: 'new-secret-123'
            })
        })
    })

    // ─── 5. appDeleteHandler ───────────────────────────────────────────
    describe('appDeleteHandler', () => {
        it('returns 202 with sent_otp and matches appDeleteResponseSchema', async () => {
            ;(appProcessor.processAppDelete as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 202, 'OTP email sent', { sentOTP: true })
            )

            const req: any = {
                url: '/api/v1/app/app-1/delete',
                method: 'POST',
                session: { data: { userId: 'user-1' } },
                params: { appId: 'app-1' },
                body: {}
            }
            const reply = createMockReply()

            await appDeleteHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(202)
            expect(reply.payload.status).toBe(true)

            const parsed = appDeleteResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({ sent_otp: true })
        })

        it('returns 200 with null data on confirmed deletion and matches appDeleteResponseSchema', async () => {
            ;(appProcessor.processAppDelete as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'App deleted successfully')
            )

            const req: any = {
                url: '/api/v1/app/app-1/delete',
                method: 'POST',
                session: { data: { userId: 'user-1' } },
                params: { appId: 'app-1' },
                body: { otp: '123456' }
            }
            const reply = createMockReply()

            await appDeleteHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = appDeleteResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toBeNull()
        })
    })

    // ─── 6. appEditHandler ─────────────────────────────────────────────
    describe('appEditHandler', () => {
        it('returns 200 with null data and matches appEditResponseSchema', async () => {
            ;(appService.isAppBelongToUser as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { isBelongToUser: true })
            )
            ;(appService.editApp as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'App edited successfully')
            )

            const req: any = {
                url: '/api/v1/app/app-1/edit',
                method: 'PATCH',
                session: { data: { userId: 'user-1' } },
                params: { appId: 'app-1' },
                body: { app_patch: { name: 'New Name' } }
            }
            const reply = createMockReply()

            await appEditHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = appEditResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toBeNull()
        })
    })

    // ─── 7. appTransferHandler ─────────────────────────────────────────
    describe('appTransferHandler', () => {
        it('returns 200 with null data and matches appTransferResponseSchema', async () => {
            ;(appProcessor.processAppTransfer as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'App ownership transferred successfully')
            )

            const req: any = {
                url: '/api/v1/app/app-1/transfer',
                method: 'POST',
                session: { data: { userId: 'user-1' } },
                params: { appId: 'app-1' },
                body: {
                    target: { type: 'email', value: 'other@example.com' },
                    password: 'password123'
                }
            }
            const reply = createMockReply()

            await appTransferHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = appTransferResponseSchema.safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toBeNull()
        })
    })
})
