import { UserGlobalRole } from '@generated/prisma/enums'
import {
    processReadUserActivities,
    processReadUserAuthorizations,
    processUserRevokeAuthorizedApp,
    USER_ACTIVITY_LOGIN_ACTIONS
} from '@processor/user.processor'
import { userActivitiesQuerySchema, userRevokeAuthorizedAppRequestSchema } from '@schema/user.schema'
import { findProfileAuthorizedList, findUserAuthorizedList, revokeAppAuthorization } from '@service/app.service'
import { AuditService } from '@service/audit.service'
import { PassportGuard } from '@service/passportguard.service'
import { findProfile, findProfileListByUser } from '@service/profile.service'
import { SessionData } from '@service/session.service'
import { findUser } from '@service/user.service'
import { structuredReturn } from '@util/common.util'

jest.mock('@service/app.service', () => ({
    findProfileAuthorizedList: jest.fn(),
    findUserAuthorizedList: jest.fn(),
    revokeAppAuthorization: jest.fn(),
    isProfileAuthorizedThisApp: jest.fn()
}))

jest.mock('@service/profile.service', () => ({
    findProfile: jest.fn(),
    findProfileListByUser: jest.fn(),
    findProfileWithPlayer: jest.fn()
}))

jest.mock('@service/user.service', () => ({
    findUser: jest.fn(),
    editUser: jest.fn(),
    isDataUnique: jest.fn()
}))

jest.mock('@service/session.service', () => ({
    revokeAllSessionsForUser: jest.fn()
}))

jest.mock('@service/passwd.service', () => ({
    checkPasswd: jest.fn()
}))

jest.mock('@service/auth.service', () => ({
    verifyPasswd: jest.fn()
}))

jest.mock('@service/mailer.service', () => ({
    sendOTPEmail: jest.fn(),
    isEmailCanSend: jest.fn(),
    verifyOTP: jest.fn()
}))

jest.mock('@service/passportguard.service', () => ({
    PassportGuard: {
        count: jest.fn()
    }
}))

jest.mock('@service/audit.service', () => ({
    AuditService: {
        recordAudit: jest.fn(),
        recordSecurityLog: jest.fn(),
        listAudits: jest.fn()
    }
}))

describe('User Processor - Authorized Apps & Revocation', () => {
    const mockPrimarySession: SessionData = {
        userId: 'user-1',
        username: 'alice',
        globalRole: UserGlobalRole.member,
        isPrimary: true,
        createdAt: 1700000000,
        expiredAt: 1700003600,
        isRotate: false,
        rotatedAt: null
    }

    beforeEach(() => {
        jest.clearAllMocks()
    })

    describe('1. 撤销归属校验 (Revocation Ownership & Access Control)', () => {
        it('revoke profile 授权：profile 属于自己 → 200 + isRecordExist: true + 记普通审计', async () => {
            ;(findProfile as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Profile found', {
                    id: 'prof-1',
                    userId: 'user-1',
                    status: 'NORMAL',
                    isPrimary: true
                })
            )
            ;(revokeAppAuthorization as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Successfully revoked authorization')
            )

            const result = await processUserRevokeAuthorizedApp('profile', 'prof-1', 'app-1', mockPrimarySession)

            expect(result.status).toBe(true)
            expect(result.code).toBe(200)
            expect(result.data).toEqual({
                revoked: true,
                isRecordExist: true
            })
            expect(revokeAppAuthorization).toHaveBeenCalledWith('profile', 'prof-1', 'app-1')
            expect(AuditService.recordAudit).toHaveBeenCalledWith({
                action: 'user.profile.oauth.app.revokeAuthorize',
                details: { profileId: 'prof-1', appId: 'app-1' }
            })
            expect(PassportGuard.count).not.toHaveBeenCalled()
            expect(AuditService.recordSecurityLog).not.toHaveBeenCalled()
        })

        it('revoke 别人的 profile → 403 + PassportGuard 计数 + recordSecurityLog（不记普通审计，不调删除）', async () => {
            ;(findProfile as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Profile found', {
                    id: 'prof-other',
                    userId: 'user-2', // 不属于当前用户 user-1
                    status: 'NORMAL',
                    isPrimary: false
                })
            )

            const result = await processUserRevokeAuthorizedApp('profile', 'prof-other', 'app-1', mockPrimarySession)

            expect(result.status).toBe(false)
            expect(result.code).toBe(403)
            expect(result.message).toBe('You can only revoke profile that belong to your account')
            expect(PassportGuard.count).toHaveBeenCalledWith('user.profile.oauth.revokeAuthThatNotBelongToUser')
            expect(AuditService.recordSecurityLog).toHaveBeenCalledWith({
                action: 'security.dangerouslyRequest.user.profile.oauth.revokeProfileAuthThatNotBelongToUser',
                details: {
                    userId: 'user-1',
                    profileId: 'prof-other',
                    appId: 'app-1'
                }
            })
            expect(AuditService.recordAudit).not.toHaveBeenCalled()
            expect(revokeAppAuthorization).not.toHaveBeenCalled()
        })

        it('revoke user：subject_id ≠ 自己 → 403 + guard revokeOtherUserAuth + 安全审计', async () => {
            const result = await processUserRevokeAuthorizedApp(
                'user',
                'user-other', // subjectUserId 不等于 session.userId
                'app-1',
                mockPrimarySession
            )

            expect(result.status).toBe(false)
            expect(result.code).toBe(403)
            expect(result.message).toBe('You can only revoke your own authorization')
            expect(PassportGuard.count).toHaveBeenCalledWith('user.oauth.revokeOtherUserAuth')
            expect(AuditService.recordSecurityLog).toHaveBeenCalledWith({
                action: 'security.dangerouslyRequest.user.oauth.revokeOtherUserAuth',
                details: {
                    userId: 'user-1',
                    targetUserId: 'user-other',
                    appId: 'app-1'
                }
            })
            expect(AuditService.recordAudit).not.toHaveBeenCalled()
            expect(revokeAppAuthorization).not.toHaveBeenCalled()
        })

        it('revoke user：subject_id = 自己 → 走到 repo 删除 + 记普通审计', async () => {
            ;(revokeAppAuthorization as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Successfully revoked authorization')
            )

            const result = await processUserRevokeAuthorizedApp('user', 'user-1', 'app-1', mockPrimarySession)

            expect(result.status).toBe(true)
            expect(result.code).toBe(200)
            expect(result.data).toEqual({
                revoked: true,
                isRecordExist: true
            })
            expect(revokeAppAuthorization).toHaveBeenCalledWith('user', 'user-1', 'app-1')
            expect(AuditService.recordAudit).toHaveBeenCalledWith({
                action: 'user.oauth.app.revokeAuthorize',
                details: { appId: 'app-1' }
            })
            expect(PassportGuard.count).not.toHaveBeenCalled()
            expect(AuditService.recordSecurityLog).not.toHaveBeenCalled()
        })

        it('profile 不存在 → 404（确认未触发风控）', async () => {
            ;(findProfile as jest.Mock).mockResolvedValue(structuredReturn(false, 404, 'Profile not found'))

            const result = await processUserRevokeAuthorizedApp(
                'profile',
                'prof-not-exist',
                'app-1',
                mockPrimarySession
            )

            expect(result.status).toBe(false)
            expect(result.code).toBe(404)
            expect(PassportGuard.count).not.toHaveBeenCalled()
            expect(AuditService.recordSecurityLog).not.toHaveBeenCalled()
            expect(revokeAppAuthorization).not.toHaveBeenCalled()
        })
    })

    describe('2. 幂等语义 (Idempotency Semantics)', () => {
        it('profile 首次撤销 → 200 + isRecordExist: true', async () => {
            ;(findProfile as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Profile found', {
                    id: 'prof-1',
                    userId: 'user-1'
                })
            )
            ;(revokeAppAuthorization as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Successfully revoked authorization')
            )

            const result = await processUserRevokeAuthorizedApp('profile', 'prof-1', 'app-1', mockPrimarySession)

            expect(result.status).toBe(true)
            expect(result.code).toBe(200)
            expect(result.data).toEqual({
                revoked: true,
                isRecordExist: true
            })
            expect(AuditService.recordAudit).toHaveBeenCalledTimes(1)
        })

        it('profile 重复撤销 / repo 返回 404 → 仍 200 + status: true + isRecordExist: false（不记普通审计）', async () => {
            ;(findProfile as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Profile found', {
                    id: 'prof-1',
                    userId: 'user-1'
                })
            )
            ;(revokeAppAuthorization as jest.Mock).mockResolvedValue(structuredReturn(false, 404, 'Resource not found'))

            const result = await processUserRevokeAuthorizedApp('profile', 'prof-1', 'app-1', mockPrimarySession)

            expect(result.status).toBe(true)
            expect(result.code).toBe(200)
            expect(result.data).toEqual({
                revoked: true,
                isRecordExist: false
            })
            // 幂等命中时无需记录真实删除的审计
            expect(AuditService.recordAudit).not.toHaveBeenCalled()
        })

        it('user 首次撤销 → 200 + isRecordExist: true', async () => {
            ;(revokeAppAuthorization as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Successfully revoked authorization')
            )

            const result = await processUserRevokeAuthorizedApp('user', 'user-1', 'app-1', mockPrimarySession)

            expect(result.status).toBe(true)
            expect(result.code).toBe(200)
            expect(result.data).toEqual({
                revoked: true,
                isRecordExist: true
            })
            expect(AuditService.recordAudit).toHaveBeenCalledTimes(1)
        })

        it('user 重复撤销 / repo 返回 404 → 仍 200 + status: true + isRecordExist: false（不记普通审计）', async () => {
            ;(revokeAppAuthorization as jest.Mock).mockResolvedValue(structuredReturn(false, 404, 'Resource not found'))

            const result = await processUserRevokeAuthorizedApp('user', 'user-1', 'app-1', mockPrimarySession)

            expect(result.status).toBe(true)
            expect(result.code).toBe(200)
            expect(result.data).toEqual({
                revoked: true,
                isRecordExist: false
            })
            expect(AuditService.recordAudit).not.toHaveBeenCalled()
        })
    })

    describe('3. 非主会话拦截 (Primary Session Guard)', () => {
        it('sessionData.isPrimary = false → 403，且底层 repo/findProfile 从未被调用', async () => {
            const nonPrimarySession: SessionData = {
                ...mockPrimarySession,
                isPrimary: false
            }

            const result = await processUserRevokeAuthorizedApp('profile', 'prof-1', 'app-1', nonPrimarySession)

            expect(result.status).toBe(false)
            expect(result.code).toBe(403)
            expect(result.message).toBe('Only primary session can do this, please elevate session first')
            expect(findProfile).not.toHaveBeenCalled()
            expect(revokeAppAuthorization).not.toHaveBeenCalled()
            expect(AuditService.recordAudit).not.toHaveBeenCalled()
            expect(AuditService.recordSecurityLog).not.toHaveBeenCalled()
            expect(PassportGuard.count).not.toHaveBeenCalled()
        })
    })

    describe('4. 列表聚合 (processReadUserAuthorizations)', () => {
        it('多 profile + user 级记录混合 → 返回顺序与结构正确，profile 字段映射对', async () => {
            ;(findUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'User found', {
                    id: 'user-1',
                    status: 'ACTIVE',
                    username: 'alice',
                    globalRole: 'USER'
                })
            )
            ;(findUserAuthorizedList as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Success', [
                    {
                        app: {
                            id: 'app-user-1',
                            name: 'User App',
                            description: 'User App Description',
                            appIcon: 'https://example.com/icon.png',
                            appUrl: 'https://example.com'
                        },
                        createdAt: new Date('2026-01-01T00:00:00Z')
                    }
                ])
            )
            ;(findProfileListByUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Success', [
                    {
                        id: 'prof-1',
                        status: 'ACTIVE',
                        isPrimary: true,
                        player: { playerName: 'AliceMC', role: 'ADMIN' }
                    },
                    {
                        id: 'prof-2',
                        status: 'NORMAL',
                        isPrimary: false,
                        player: null
                    }
                ])
            )
            ;(findProfileAuthorizedList as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Success', [
                    {
                        profileId: 'prof-1',
                        createdAt: new Date('2026-01-02T00:00:00Z'),
                        app: {
                            id: 'app-prof-1',
                            name: 'Profile App',
                            description: null,
                            appIcon: null,
                            appUrl: null
                        }
                    }
                ])
            )

            const result = await processReadUserAuthorizations('user-1')

            expect(result.status).toBe(true)
            expect(result.code).toBe(200)
            expect(Array.isArray(result.data)).toBe(true)
            expect(result.data).toHaveLength(3)

            // 验证 User 级记录在首位
            expect(result.data![0]).toEqual({
                subjectType: 'user',
                subjectId: 'user-1',
                user: {
                    id: 'user-1',
                    status: 'ACTIVE',
                    username: 'alice',
                    globalRole: 'USER'
                },
                authorizedApps: [
                    {
                        id: 'app-user-1',
                        name: 'User App',
                        description: 'User App Description',
                        appIcon: 'https://example.com/icon.png',
                        appUrl: 'https://example.com',
                        authorizedAt: new Date('2026-01-01T00:00:00Z')
                    }
                ]
            })

            // 验证带 Player 的 Profile 记录
            expect(result.data![1]).toEqual({
                subjectType: 'profile',
                subjectId: 'prof-1',
                profile: {
                    id: 'prof-1',
                    status: 'ACTIVE',
                    playerName: 'AliceMC',
                    playerRole: 'ADMIN',
                    isPrimary: true
                },
                authorizedApps: [
                    {
                        id: 'app-prof-1',
                        name: 'Profile App',
                        description: null,
                        appIcon: null,
                        appUrl: null,
                        authorizedAt: new Date('2026-01-02T00:00:00Z')
                    }
                ]
            })

            // 验证无 Player 且该 Profile 无授权应用的映射
            expect(result.data![2]).toEqual({
                subjectType: 'profile',
                subjectId: 'prof-2',
                profile: {
                    id: 'prof-2',
                    status: 'NORMAL',
                    playerName: undefined,
                    playerRole: undefined,
                    isPrimary: false
                },
                authorizedApps: []
            })
        })

        it('无 profile 的用户 → 提前返回 user 分组，200 且返回数组', async () => {
            ;(findUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'User found', {
                    id: 'user-1',
                    status: 'ACTIVE',
                    username: 'alice',
                    globalRole: 'USER'
                })
            )
            ;(findUserAuthorizedList as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'Success', []))
            ;(findProfileListByUser as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'No profiles', []))

            const result = await processReadUserAuthorizations('user-1')

            expect(result.status).toBe(true)
            expect(result.code).toBe(200)
            expect(Array.isArray(result.data)).toBe(true)
            expect(result.data).toHaveLength(1)
            expect(result.data![0].subjectType).toBe('user')
            expect(findProfileAuthorizedList).not.toHaveBeenCalled()
        })

        it('findProfileAuthorizedList 批量查询失败 → 500 且不带半截数据', async () => {
            ;(findUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'User found', {
                    id: 'user-1',
                    status: 'ACTIVE',
                    username: 'alice',
                    globalRole: 'USER'
                })
            )
            ;(findUserAuthorizedList as jest.Mock).mockResolvedValue(structuredReturn(true, 200, 'Success', []))
            ;(findProfileListByUser as jest.Mock).mockResolvedValue(
                structuredReturn(true, 200, 'Success', [
                    { id: 'prof-1', status: 'ACTIVE', isPrimary: true, player: null }
                ])
            )
            ;(findProfileAuthorizedList as jest.Mock).mockResolvedValue(structuredReturn(false, 500, 'Database error'))

            const result = await processReadUserAuthorizations('user-1')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
            expect(result.message).toBe('Failed to get profile authorized app list')
        })
    })

    describe('5. 输入边界 (userRevokeAuthorizedAppRequestSchema)', () => {
        it('空串 app_id / subject_id 被拒绝 (400 校验)', () => {
            const emptyAppId = userRevokeAuthorizedAppRequestSchema.safeParse({
                app_id: '',
                subject_type: 'profile',
                subject_id: 'prof-1'
            })
            expect(emptyAppId.success).toBe(false)

            const emptySubjectId = userRevokeAuthorizedAppRequestSchema.safeParse({
                app_id: 'app-1',
                subject_type: 'profile',
                subject_id: ''
            })
            expect(emptySubjectId.success).toBe(false)
        })

        it('非法 subject_type 被拒绝', () => {
            const invalidType = userRevokeAuthorizedAppRequestSchema.safeParse({
                app_id: 'app-1',
                subject_type: 'unknown_type',
                subject_id: 'id-1'
            })
            expect(invalidType.success).toBe(false)
        })

        it('合法输入校验通过', () => {
            const validProfile = userRevokeAuthorizedAppRequestSchema.safeParse({
                app_id: 'app-1',
                subject_type: 'profile',
                subject_id: 'prof-1'
            })
            expect(validProfile.success).toBe(true)

            const validUser = userRevokeAuthorizedAppRequestSchema.safeParse({
                app_id: 'app-1',
                subject_type: 'user',
                subject_id: 'user-1'
            })
            expect(validUser.success).toBe(true)
        })
    })

    describe('6. 用户近期活动 (processReadUserActivities)', () => {
        it('返回账号密码登录与 Verifier 登录记录，回填玩家名并剥离内部审计字段', async () => {
            const t1 = new Date('2026-12-19T12:00:00.000Z')
            const t2 = new Date('2026-12-19T10:00:00.000Z')

            ;(AuditService.listAudits as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Successfully read audit logs', {
                    items: [
                        {
                            id: 102,
                            action: 'user.account.login.success',
                            details: { userId: 'user-1', internalSecret: 'should-not-leak' },
                            timestamp: t1,
                            ipAddress: '1.2.3.4',
                            userAgent: 'Mozilla/5.0 Chrome',
                            requestId: 'req-102',
                            userId: 'user-1',
                            profileId: null,
                            operatorId: null
                        },
                        {
                            id: 101,
                            action: 'user.verifier.login.success',
                            details: { playerUUID: 'player-uuid-1', profileId: 'prof-1' },
                            timestamp: t2,
                            ipAddress: '5.6.7.8',
                            userAgent: 'Mozilla/5.0 Firefox',
                            requestId: 'req-101',
                            userId: 'user-1',
                            profileId: 'prof-1',
                            operatorId: null
                        }
                    ],
                    total: 2,
                    offset: 0,
                    limit: 20
                })
            )
            ;(findProfileListByUser as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Success', [
                    {
                        id: 'prof-1',
                        status: 'active',
                        isPrimary: true,
                        player: {
                            id: 'player-1',
                            uuid: 'player-uuid-1',
                            playerName: 'Steve',
                            role: 'member'
                        }
                    }
                ])
            )

            const result = await processReadUserActivities('user-1', { offset: 0, limit: 20 })

            expect(AuditService.listAudits).toHaveBeenCalledWith(0, 20, {
                userId: 'user-1',
                actions: [...USER_ACTIVITY_LOGIN_ACTIONS],
                from: undefined,
                to: undefined
            })
            expect(findProfileListByUser).toHaveBeenCalledWith('user-1')
            expect(result.status).toBe(true)
            expect(result.code).toBe(200)
            expect(result.data).toEqual({
                items: [
                    {
                        id: 102,
                        category: 'auth',
                        action: 'user.account.login.success',
                        method: 'password',
                        timestamp: t1,
                        ipAddress: '1.2.3.4',
                        userAgent: 'Mozilla/5.0 Chrome',
                        profile: null
                    },
                    {
                        id: 101,
                        category: 'auth',
                        action: 'user.verifier.login.success',
                        method: 'verifier',
                        timestamp: t2,
                        ipAddress: '5.6.7.8',
                        userAgent: 'Mozilla/5.0 Firefox',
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
            })
            expect(result.data?.items[0]).not.toHaveProperty('details')
            expect(result.data?.items[0]).not.toHaveProperty('requestId')
            expect(result.data?.items[0]).not.toHaveProperty('operatorId')
        })

        it('仅有密码登录记录时不触发 findProfileListByUser 额外查询', async () => {
            const t1 = new Date('2026-12-19T12:00:00.000Z')
            ;(AuditService.listAudits as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Successfully read audit logs', {
                    items: [
                        {
                            id: 201,
                            action: 'user.account.login.success',
                            details: { userId: 'user-1' },
                            timestamp: t1,
                            ipAddress: '10.0.0.1',
                            userAgent: null,
                            requestId: 'req-201',
                            userId: 'user-1',
                            profileId: null,
                            operatorId: null
                        }
                    ],
                    total: 1,
                    offset: 0,
                    limit: 10
                })
            )

            const result = await processReadUserActivities('user-1', { offset: 0, limit: 10 })

            expect(result.status).toBe(true)
            expect(findProfileListByUser).not.toHaveBeenCalled()
            expect(result.data?.items).toHaveLength(1)
        })

        it('Verifier 登录对应的 Profile 已删除或查询失败时优雅降级保留 profileId 与 playerUuid', async () => {
            const t1 = new Date('2026-12-19T12:00:00.000Z')
            ;(AuditService.listAudits as jest.Mock).mockResolvedValueOnce(
                structuredReturn(true, 200, 'Successfully read audit logs', {
                    items: [
                        {
                            id: 301,
                            action: 'user.verifier.login.success',
                            details: { playerUUID: 'deleted-player-uuid', profileId: 'deleted-prof' },
                            timestamp: t1,
                            ipAddress: '9.9.9.9',
                            userAgent: 'UA',
                            requestId: 'req-301',
                            userId: 'user-1',
                            profileId: 'deleted-prof',
                            operatorId: null
                        }
                    ],
                    total: 1,
                    offset: 0,
                    limit: 20
                })
            )
            ;(findProfileListByUser as jest.Mock).mockResolvedValueOnce(structuredReturn(false, 500, 'DB hiccup'))

            const result = await processReadUserActivities('user-1')

            expect(result.status).toBe(true)
            expect(result.code).toBe(200)
            expect(result.data?.items[0].profile).toEqual({
                id: 'deleted-prof',
                playerName: null,
                playerUuid: 'deleted-player-uuid'
            })
        })

        it('非法分页、非整数、NaN 或无效日期返回 400 且不查询审计表', async () => {
            const invalidLimit = await processReadUserActivities('user-1', { limit: 51 })
            expect(invalidLimit.status).toBe(false)
            expect(invalidLimit.code).toBe(400)

            const nanLimit = await processReadUserActivities('user-1', { limit: Number.NaN })
            expect(nanLimit.status).toBe(false)
            expect(nanLimit.code).toBe(400)

            const floatOffset = await processReadUserActivities('user-1', { offset: 1.5 })
            expect(floatOffset.status).toBe(false)
            expect(floatOffset.code).toBe(400)

            const hugeOffset = await processReadUserActivities('user-1', { offset: 10001 })
            expect(hugeOffset.status).toBe(false)
            expect(hugeOffset.code).toBe(400)

            const invalidDate = await processReadUserActivities('user-1', { from: new Date('invalid') })
            expect(invalidDate.status).toBe(false)
            expect(invalidDate.code).toBe(400)

            const invalidRange = await processReadUserActivities('user-1', {
                from: new Date('2026-12-20T00:00:00.000Z'),
                to: new Date('2026-12-19T00:00:00.000Z')
            })
            expect(invalidRange.status).toBe(false)
            expect(invalidRange.code).toBe(400)
            expect(AuditService.listAudits).not.toHaveBeenCalled()
        })

        it('userActivitiesQuerySchema 校验默认值、偏移上限与带时区偏移的 ISO 8601 时间戳', () => {
            const defaults = userActivitiesQuerySchema.safeParse({})
            expect(defaults.success).toBe(true)
            if (defaults.success) {
                expect(defaults.data).toEqual({ offset: 0, limit: 20 })
            }

            expect(userActivitiesQuerySchema.safeParse({ limit: 51 }).success).toBe(false)
            expect(userActivitiesQuerySchema.safeParse({ offset: -1 }).success).toBe(false)
            expect(userActivitiesQuerySchema.safeParse({ offset: 10001 }).success).toBe(false)
            expect(userActivitiesQuerySchema.safeParse({ from: 'not-a-date' }).success).toBe(false)
            expect(
                userActivitiesQuerySchema.safeParse({
                    offset: '10',
                    limit: '25',
                    from: '2026-12-01T00:00:00.000Z',
                    to: '2026-12-19T20:00:00+08:00'
                }).success
            ).toBe(true)
        })
    })
})
