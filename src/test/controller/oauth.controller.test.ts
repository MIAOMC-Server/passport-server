/* eslint-disable @typescript-eslint/no-explicit-any */
import {
    authorizeOAuthSubjectHandler,
    consentOAuthSubjectHandler,
    fetchOAuthSubjectsHandler,
    initOAuthTicketHandler,
    redeemOAuthIntrospectHandler,
    redeemOAuthTicketHandler,
    requireOAuthIntrospectHandler
} from '@controller/oauth.controller'
import * as oauthProcessor from '@processor/oauth.processor'
import {
    OAuthAuthorizeResponse,
    oauthAuthorizeResponseSchema,
    OAuthConsentResponse,
    oauthConsentResponseSchema,
    OAuthIntrospectRedeemResponse,
    oauthIntrospectRedeemResponseSchema,
    OAuthIntrospectRequireResponse,
    oauthIntrospectRequireResponseSchema,
    OAuthSubjectsResponse,
    oauthSubjectsResponseSchema,
    OAuthTicketGenerateResponse,
    oauthTicketGenerateResponseSchema,
    OAuthTicketRedeemResponse,
    oauthTicketRedeemResponseSchema
} from '@schema/api/oauth/response.schema'
import { SnakeCaseProps, structuredReturn } from '@util/common.util'

jest.mock('@processor/oauth.processor', () => ({
    processAppTicketInitialization: jest.fn(),
    processAppTicketRedemption: jest.fn(),
    processAppIntrospectRedeem: jest.fn(),
    processAppIntrospectRequire: jest.fn(),
    processSubjectFetch: jest.fn(),
    processSubjectConsent: jest.fn(),
    processSubjectAuthorize: jest.fn()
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

describe('oauth.controller response contract test', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    // ─── 0. 静态类型契约校验 (Compile-time Type Contract) ───────────────
    it('verifies all processor return types match API response schemas after snake_case transformation', () => {
        type Check<T extends U, U> = T
        type T1 = Check<
            SnakeCaseProps<
                NonNullable<Awaited<ReturnType<typeof oauthProcessor.processAppTicketInitialization>>['data']>
            >,
            OAuthTicketGenerateResponse
        >
        type T2 = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof oauthProcessor.processAppTicketRedemption>>['data']>>,
            OAuthTicketRedeemResponse
        >
        type T3 = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof oauthProcessor.processSubjectFetch>>['data']>>,
            OAuthSubjectsResponse
        >
        type T4 = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof oauthProcessor.processSubjectConsent>>['data']>>,
            OAuthConsentResponse
        >
        type T5 = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof oauthProcessor.processSubjectAuthorize>>['data']>>,
            OAuthAuthorizeResponse
        >
        type T6 = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof oauthProcessor.processAppIntrospectRedeem>>['data']>>,
            OAuthIntrospectRedeemResponse
        >
        type T7 = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof oauthProcessor.processAppIntrospectRequire>>['data']>>,
            OAuthIntrospectRequireResponse
        >

        const dummy: [T1, T2, T3, T4, T5, T6, T7] = null as any
        expect(dummy).toBeNull()
    })

    // ─── 0. 静态类型契约校验 (Compile-time Type Contract) ───────────────
    it('verifies all processor return types match API response schemas after snake_case transformation', () => {
        type Check<T extends U, U> = T
        type T1 = Check<
            SnakeCaseProps<
                NonNullable<Awaited<ReturnType<typeof oauthProcessor.processAppTicketInitialization>>['data']>
            >,
            OAuthTicketGenerateResponse
        >
        type T2 = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof oauthProcessor.processAppTicketRedemption>>['data']>>,
            OAuthTicketRedeemResponse
        >
        type T3 = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof oauthProcessor.processSubjectFetch>>['data']>>,
            OAuthSubjectsResponse
        >
        type T4 = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof oauthProcessor.processSubjectConsent>>['data']>>,
            OAuthConsentResponse
        >
        type T5 = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof oauthProcessor.processSubjectAuthorize>>['data']>>,
            OAuthAuthorizeResponse
        >
        type T6 = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof oauthProcessor.processAppIntrospectRedeem>>['data']>>,
            OAuthIntrospectRedeemResponse
        >
        type T7 = Check<
            SnakeCaseProps<NonNullable<Awaited<ReturnType<typeof oauthProcessor.processAppIntrospectRequire>>['data']>>,
            OAuthIntrospectRequireResponse
        >

        const dummy: [T1, T2, T3, T4, T5, T6, T7] = null as any
        expect(dummy).toBeNull()
    })

    // ─── 1. initOAuthTicketHandler ─────────────────────────────────────
    describe('initOAuthTicketHandler', () => {
        it('returns 200 and reply.payload.data strictly matches oauthTicketGenerateResponseSchema', async () => {
            const mockProcessorData = {
                ticket: 'mock-ticket-token-123',
                redirect_to: 'https://passport.miaomc.cn/oauth?ticket=mock-ticket-token-123'
            }
            ;(oauthProcessor.processAppTicketInitialization as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'OAuth ticket initialized successfully', mockProcessorData)
            )

            const req: any = {
                url: '/api/v1/oauth/ticket/generate',
                method: 'POST',
                app: { id: 'app-uuid-1' },
                body: { redirect_url: 'https://app.example.com/callback' }
            }
            const reply = createMockReply()

            await initOAuthTicketHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            // strict 验证：任何字段不匹配或多余缺失都会判定失败
            const parsed = oauthTicketGenerateResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({
                ticket: 'mock-ticket-token-123',
                redirect_to: 'https://passport.miaomc.cn/oauth?ticket=mock-ticket-token-123'
            })
        })

        it('returns 403 when app is missing', async () => {
            const req: any = {
                url: '/api/v1/oauth/ticket/generate',
                method: 'POST',
                app: {},
                body: { redirect_url: 'https://app.example.com/callback' }
            }
            const reply = createMockReply()

            await initOAuthTicketHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(403)
            expect(reply.payload.status).toBe(false)
        })

        it('returns 400 when redirect_url is missing', async () => {
            const req: any = {
                url: '/api/v1/oauth/ticket/generate',
                method: 'POST',
                app: { id: 'app-uuid-1' },
                body: {}
            }
            const reply = createMockReply()

            await initOAuthTicketHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(400)
            expect(reply.payload.status).toBe(false)
        })
    })

    // ─── 2. redeemOAuthTicketHandler ───────────────────────────────────
    describe('redeemOAuthTicketHandler', () => {
        it('returns 200 and reply.payload.data strictly matches oauthTicketRedeemResponseSchema', async () => {
            const mockProcessorData = {
                introspectToken: 'introspect-hex-token-123'
            }
            ;(oauthProcessor.processAppTicketRedemption as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Ticket redeemed successfully', mockProcessorData)
            )

            const req: any = {
                url: '/api/v1/oauth/ticket/redeem',
                method: 'POST',
                app: { id: 'app-uuid-1' },
                body: { ticket: 'valid-ticket-token' }
            }
            const reply = createMockReply()

            await redeemOAuthTicketHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = oauthTicketRedeemResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({
                introspect_token: 'introspect-hex-token-123'
            })
        })

        it('returns 400 when ticket is missing', async () => {
            const req: any = {
                url: '/api/v1/oauth/ticket/redeem',
                method: 'POST',
                app: { id: 'app-uuid-1' },
                body: {}
            }
            const reply = createMockReply()

            await redeemOAuthTicketHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(400)
            expect(reply.payload.status).toBe(false)
        })
    })

    // ─── 3. fetchOAuthSubjectsHandler ──────────────────────────────────
    describe('fetchOAuthSubjectsHandler', () => {
        it('returns 200 and reply.payload.data strictly matches oauthSubjectsResponseSchema for profile mode', async () => {
            const mockProcessorData = {
                subjectType: 'profile' as const,
                appInfo: {
                    id: 'app-1',
                    name: 'Test App',
                    description: 'Test description',
                    appIcon: 'https://example.com/icon.png',
                    appUrl: 'https://example.com',
                    scopes: ['passport:identity:basic']
                },
                subjects: [
                    {
                        subjectId: 'prof-1',
                        subjectName: 'Steve',
                        alreadyConsented: false,
                        profile: {
                            playerRole: 'player',
                            isPrimary: true
                        }
                    }
                ]
            }
            ;(oauthProcessor.processSubjectFetch as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Subjects fetched successfully', mockProcessorData)
            )

            const req: any = {
                url: '/api/v1/oauth/subjects',
                method: 'GET',
                session: { data: { userId: 'user-1', isPrimary: true } },
                query: { ticket: 'valid-ticket' }
            }
            const reply = createMockReply()

            await fetchOAuthSubjectsHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = oauthSubjectsResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({
                subject_type: 'profile',
                app_info: {
                    id: 'app-1',
                    name: 'Test App',
                    description: 'Test description',
                    app_icon: 'https://example.com/icon.png',
                    app_url: 'https://example.com',
                    scopes: ['passport:identity:basic']
                },
                subjects: [
                    {
                        subject_id: 'prof-1',
                        subject_name: 'Steve',
                        already_consented: false,
                        profile: {
                            player_role: 'player',
                            is_primary: true
                        }
                    }
                ]
            })
        })

        it('returns 200 and reply.payload.data strictly matches oauthSubjectsResponseSchema for user mode', async () => {
            const mockProcessorData = {
                subjectType: 'user' as const,
                appInfo: {
                    id: 'app-1',
                    name: 'Test App',
                    description: null,
                    appIcon: null,
                    appUrl: null,
                    scopes: ['passport:identity:basic']
                },
                subject: {
                    subjectId: 'user-1',
                    subjectName: 'Alex',
                    alreadyConsented: true
                }
            }
            ;(oauthProcessor.processSubjectFetch as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Subjects fetched successfully', mockProcessorData)
            )

            const req: any = {
                url: '/api/v1/oauth/subjects',
                method: 'GET',
                session: { data: { userId: 'user-1', isPrimary: true } },
                query: { ticket: 'valid-ticket' }
            }
            const reply = createMockReply()

            await fetchOAuthSubjectsHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = oauthSubjectsResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({
                subject_type: 'user',
                app_info: {
                    id: 'app-1',
                    name: 'Test App',
                    description: null,
                    app_icon: null,
                    app_url: null,
                    scopes: ['passport:identity:basic']
                },
                subject: {
                    subject_id: 'user-1',
                    subject_name: 'Alex',
                    already_consented: true
                }
            })
        })

        it('returns 400 when ticket is missing', async () => {
            const req: any = {
                url: '/api/v1/oauth/subjects',
                method: 'GET',
                session: { data: { userId: 'user-1' } },
                query: {}
            }
            const reply = createMockReply()

            await fetchOAuthSubjectsHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(400)
            expect(reply.payload.status).toBe(false)
        })
    })

    // ─── 4. consentOAuthSubjectHandler ─────────────────────────────────
    describe('consentOAuthSubjectHandler', () => {
        it('returns 200 and reply.payload.data strictly matches oauthConsentResponseSchema', async () => {
            const mockProcessorData = { consent: true }
            ;(oauthProcessor.processSubjectConsent as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Subject consented successfully', mockProcessorData)
            )

            const req: any = {
                url: '/api/v1/oauth/consent',
                method: 'POST',
                session: { data: { userId: 'user-1' } },
                body: { ticket: 'valid-ticket', subject_id: 'prof-1' }
            }
            const reply = createMockReply()

            await consentOAuthSubjectHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = oauthConsentResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({ consent: true })
        })

        it('returns 400 when ticket or subject_id is missing', async () => {
            const req: any = {
                url: '/api/v1/oauth/consent',
                method: 'POST',
                session: { data: { userId: 'user-1' } },
                body: { ticket: 'valid-ticket' }
            }
            const reply = createMockReply()

            await consentOAuthSubjectHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(400)
            expect(reply.payload.status).toBe(false)
        })
    })

    // ─── 5. authorizeOAuthSubjectHandler ───────────────────────────────
    describe('authorizeOAuthSubjectHandler', () => {
        it('returns 200 and reply.payload.data strictly matches oauthAuthorizeResponseSchema', async () => {
            const mockProcessorData = {
                authorized: true,
                redirect_to: 'https://app.example.com/callback?ticket=valid-ticket'
            }
            ;(oauthProcessor.processSubjectAuthorize as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Subject authorized successfully', mockProcessorData)
            )

            const req: any = {
                url: '/api/v1/oauth/authorize',
                method: 'POST',
                session: { data: { userId: 'user-1' } },
                body: { ticket: 'valid-ticket', subject_id: 'prof-1' }
            }
            const reply = createMockReply()

            await authorizeOAuthSubjectHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = oauthAuthorizeResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({
                authorized: true,
                redirect_to: 'https://app.example.com/callback?ticket=valid-ticket'
            })
        })
    })

    // ─── 6. redeemOAuthIntrospectHandler ───────────────────────────────
    describe('redeemOAuthIntrospectHandler', () => {
        it('returns 200 and reply.payload.data strictly matches oauthIntrospectRedeemResponseSchema', async () => {
            const mockProcessorData = {
                introspectData: {
                    appId: 'app-1',
                    subjectType: 'user',
                    subjectId: 'user-1',
                    subjectName: 'TestUser'
                },
                requiredData: {
                    user: { username: 'TestUser' }
                }
            }
            ;(oauthProcessor.processAppIntrospectRedeem as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Introspect token is valid', mockProcessorData)
            )

            const req: any = {
                url: '/api/v1/oauth/introspect/redeem',
                method: 'GET',
                app: { id: 'app-1' },
                introspect: { token: 'it-token-123', data: { appId: 'app-1' } }
            }
            const reply = createMockReply()

            await redeemOAuthIntrospectHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = oauthIntrospectRedeemResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({
                introspect_data: {
                    app_id: 'app-1',
                    subject_type: 'user',
                    subject_id: 'user-1',
                    subject_name: 'TestUser'
                },
                required_data: {
                    user: { username: 'TestUser' }
                }
            })
        })

        it('returns 403 when introspect token or app is missing', async () => {
            const req: any = {
                url: '/api/v1/oauth/introspect/redeem',
                method: 'GET',
                app: {},
                introspect: undefined
            }
            const reply = createMockReply()

            await redeemOAuthIntrospectHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(403)
            expect(reply.payload.status).toBe(false)
        })
    })

    // ─── 7. requireOAuthIntrospectHandler ──────────────────────────────
    describe('requireOAuthIntrospectHandler', () => {
        it('returns 200 and reply.payload.data strictly matches oauthIntrospectRequireResponseSchema for email', async () => {
            const mockProcessorData = { email: 'user@example.com' }
            ;(oauthProcessor.processAppIntrospectRequire as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Claim resolved successfully', mockProcessorData)
            )

            const req: any = {
                url: '/api/v1/oauth/introspect/require',
                method: 'POST',
                app: { id: 'app-1' },
                introspect: { token: 'it-token-123', data: { appId: 'app-1' } },
                body: { required: 'email' }
            }
            const reply = createMockReply()

            await requireOAuthIntrospectHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = oauthIntrospectRequireResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({ email: 'user@example.com' })
        })

        it('returns 200 and reply.payload.data strictly matches oauthIntrospectRequireResponseSchema for realId', async () => {
            const mockProcessorData = { realId: 'real-subject-uuid-123' }
            ;(oauthProcessor.processAppIntrospectRequire as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Claim resolved successfully', mockProcessorData)
            )

            const req: any = {
                url: '/api/v1/oauth/introspect/require',
                method: 'POST',
                app: { id: 'app-1' },
                introspect: { token: 'it-token-123', data: { appId: 'app-1' } },
                body: { required: 'real_id' }
            }
            const reply = createMockReply()

            await requireOAuthIntrospectHandler(req, reply)

            expect(reply.status).toHaveBeenCalledWith(200)
            expect(reply.payload.status).toBe(true)

            const parsed = oauthIntrospectRequireResponseSchema.strict().safeParse(reply.payload.data)
            expect(parsed.success).toBe(true)
            expect(reply.payload.data).toEqual({ real_id: 'real-subject-uuid-123' })
        })
    })
})
