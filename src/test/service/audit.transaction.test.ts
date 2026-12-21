const mockRootAuditCreate = jest.fn().mockResolvedValue({ id: 1 })
const mockRootSecurityCreate = jest.fn().mockResolvedValue({ id: 1 })
const mockTxAuditCreate = jest.fn().mockResolvedValue({ id: 2 })
const mockTxSecurityCreate = jest.fn().mockResolvedValue({ id: 2 })

const mockTxClient = {
    auditLog: { create: mockTxAuditCreate },
    securityAuditLog: { create: mockTxSecurityCreate }
}

const mockTransaction = jest.fn(async <T>(cb: (tx: typeof mockTxClient) => Promise<T>) => cb(mockTxClient))

jest.mock('@prisma/adapter-pg', () => ({
    PrismaPg: jest.fn().mockImplementation(() => ({}))
}))

jest.mock('@generated/prisma/client', () => ({
    PrismaClient: jest.fn().mockImplementation(() => ({
        $transaction: mockTransaction,
        $disconnect: jest.fn().mockResolvedValue(undefined),
        auditLog: { create: mockRootAuditCreate },
        securityAuditLog: { create: mockRootSecurityCreate }
    }))
}))

jest.mock('@util/getConfig.util', () => ({
    appConfig: jest.fn((name: string, _type?: string, defaultValue?: unknown) => {
        if (name === 'DATABASE_URL') return 'postgresql://test:test@localhost:5432/test'
        if (name === 'DEBUG') return false
        if (name === 'LOG_LEVEL') return 'ERROR'
        return defaultValue
    })
}))

import { runInTransaction } from '@repo/index.repo'
import { AuditService } from '@service/audit.service'
import { ContextService } from '@service/context.service'

const flushAsync = () => new Promise<void>((resolve) => setImmediate(resolve))

describe('AuditService transaction commit/rollback semantics', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    it('discards deferred success audits on rollback while persisting failed and security audits immediately on root client', async () => {
        await expect(
            runInTransaction(async () => {
                AuditService.recordAudit({
                    action: 'system.player.create.success',
                    details: { playerId: 'player-1' }
                })
                AuditService.recordAudit({
                    action: 'user.account.register.success',
                    details: { userId: 'user-1' }
                })
                AuditService.recordAudit({
                    action: 'user.profile.create.success',
                    details: { profileId: 'prof-1', userId: 'user-1' },
                    userId: 'user-1',
                    profileId: 'prof-1'
                })

                // 事务未提交前，成功审计不得提前落库
                await flushAsync()
                expect(mockRootAuditCreate).not.toHaveBeenCalled()
                expect(mockTxAuditCreate).not.toHaveBeenCalled()

                AuditService.recordAudit({
                    action: 'user.profile.create.failed',
                    details: { userId: 'user-1', errorReason: 'constraint error' },
                    userId: 'user-1'
                })
                AuditService.recordSecurityLog({
                    action: 'security.dangerouslyRequest.user.profile.profileThatNotBelongToUser',
                    details: { userId: 'user-1', profileId: 'prof-other' }
                })

                throw new Error('simulated rollback')
            })
        ).rejects.toThrow('simulated rollback')

        await flushAsync()

        // 绝不借用事务 tx 客户端执行审计写入
        expect(mockTxAuditCreate).not.toHaveBeenCalled()
        expect(mockTxSecurityCreate).not.toHaveBeenCalled()

        // 仅 failed 审计和 security 日志落库；三条 success 审计全部丢弃
        expect(mockRootAuditCreate).toHaveBeenCalledTimes(1)
        expect(mockRootAuditCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ action: 'user.profile.create.failed' })
            })
        )
        expect(mockRootSecurityCreate).toHaveBeenCalledTimes(1)
        expect(mockRootSecurityCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    action: 'security.dangerouslyRequest.user.profile.profileThatNotBelongToUser'
                })
            })
        )
    })

    it('flushes deferred success audits after transaction commit on root client with captured context', async () => {
        await ContextService.runInGlobalContext(
            {
                ipAddress: '203.0.113.5',
                userAgent: 'jest',
                operatorId: 'admin-1',
                isAdminOperation: true,
                challengeEnabled: false,
                challengeVerified: false,
                requestId: 'req-tx-1'
            },
            async () => {
                await runInTransaction(async () => {
                    AuditService.recordAudit({
                        action: 'system.player.create.success',
                        details: { playerId: 'player-2' }
                    })
                    AuditService.recordAudit({
                        action: 'user.profile.create.success',
                        details: { profileId: 'prof-2', userId: 'user-2' },
                        userId: 'user-2',
                        profileId: 'prof-2'
                    })

                    await flushAsync()
                    expect(mockRootAuditCreate).not.toHaveBeenCalled()
                    expect(mockTxAuditCreate).not.toHaveBeenCalled()
                })
            }
        )

        await flushAsync()

        expect(mockTxAuditCreate).not.toHaveBeenCalled()
        expect(mockRootAuditCreate).toHaveBeenCalledTimes(2)
        expect(mockRootAuditCreate).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
                data: expect.objectContaining({
                    action: 'admin.system.player.create.success',
                    operatorId: 'admin-1',
                    ipAddress: '203.0.113.5',
                    requestId: 'req-tx-1'
                })
            })
        )
        expect(mockRootAuditCreate).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                data: expect.objectContaining({
                    action: 'admin.user.profile.create.success',
                    operatorId: 'admin-1',
                    ipAddress: '203.0.113.5',
                    requestId: 'req-tx-1'
                })
            })
        )
    })

    it('writes immediately when called outside a transaction', async () => {
        AuditService.recordAudit({
            action: 'user.profile.create.success',
            details: { profileId: 'prof-3', userId: 'user-3' },
            userId: 'user-3',
            profileId: 'prof-3'
        })

        await flushAsync()

        expect(mockTxAuditCreate).not.toHaveBeenCalled()
        expect(mockRootAuditCreate).toHaveBeenCalledTimes(1)
        expect(mockRootAuditCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ action: 'user.profile.create.success' })
            })
        )
    })
})
