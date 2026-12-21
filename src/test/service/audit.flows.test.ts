import { AsyncLocalStorage } from 'node:async_hooks'

import { applyTestEnvDefaults, memoryCache, memoryDb } from '../harness/offlineEnv'

applyTestEnvDefaults()

const mockTxAls = new AsyncLocalStorage<{ afterCommitHooks: Array<() => void> }>()
const mockRunInTransaction = jest.fn(async <T>(cb: () => Promise<T>) => {
    const afterCommitHooks: Array<() => void> = []
    const result = await mockTxAls.run({ afterCommitHooks }, cb)
    for (const hook of afterCommitHooks) hook()
    return result
})
const mockOnTransactionCommit = jest.fn((hook: () => void) => {
    const store = mockTxAls.getStore()
    if (!store) return false
    store.afterCommitHooks.push(hook)
    return true
})
const mockRunOutsideTransaction = jest.fn(<T>(cb: () => T) => mockTxAls.exit(cb))

jest.mock('@repo/index.repo', () => ({
    db: memoryDb,
    runInTransaction: <T>(cb: () => Promise<T>) => mockRunInTransaction(cb),
    onTransactionCommit: (hook: () => void) => mockOnTransactionCommit(hook),
    runOutsideTransaction: <T>(cb: () => T) => mockRunOutsideTransaction(cb)
}))
jest.mock('@repo/cache.repo', () => ({ cache: memoryCache }))

jest.mock('@service/auth.service', () => ({
    verifyPasswd: jest.fn()
}))
jest.mock('@service/player.service', () => ({
    createPlayer: jest.fn()
}))
jest.mock('@service/profile.service', () => ({
    createProfile: jest.fn(),
    findProfileListByUser: jest.fn(),
    findProfileWithPlayer: jest.fn()
}))
jest.mock('@service/session.service', () => ({
    createSession: jest.fn(),
    editSession: jest.fn(),
    revokeAllSessionsForUser: jest.fn()
}))
jest.mock('@service/passportguard.service', () => ({
    PassportGuard: {
        evaluateAction: jest.fn().mockResolvedValue({ allowed: true }),
        count: jest.fn()
    }
}))
jest.mock('@processor/auth.processor', () => ({
    processUserRegister: jest.fn()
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

import { processUserRegister } from '@processor/auth.processor'
import { processExistingUserBind, processNewUserBind } from '@processor/bind.processor'
import { processSessionGeneration } from '@processor/session.processor'
import { AuditService } from '@service/audit.service'
import { verifyPasswd } from '@service/auth.service'
import { ContextService } from '@service/context.service'
import { createPlayer } from '@service/player.service'
import { createProfile, findProfileListByUser, findProfileWithPlayer } from '@service/profile.service'
import { createSession } from '@service/session.service'
import { editUser } from '@service/user.service'
import { structuredReturn } from '@util/common.util'

describe('audit flows (admin prefix, transaction exit, bind, session, editUser)', () => {
    beforeEach(async () => {
        jest.clearAllMocks()
        jest.restoreAllMocks()
        memoryDb.reset()
        memoryCache.reset()
    })

    it('prepends admin. prefix, injects operatorId, and runs audit insert outside transaction', async () => {
        const recordPromise = new Promise<void>((resolve) => {
            ContextService.runInGlobalContext(
                {
                    ipAddress: '127.0.0.1',
                    userAgent: 'jest',
                    operatorId: 'admin-1',
                    isAdminOperation: true,
                    challengeEnabled: false,
                    challengeVerified: false,
                    requestId: 'req-admin-1'
                },
                () => {
                    AuditService.recordAudit({
                        action: 'user.app.update.success',
                        details: {
                            appId: 'app-1',
                            changes: { status: { former: 'active', current: 'suspended' } }
                        },
                        userId: 'member-1'
                    })
                    setImmediate(resolve)
                }
            )
        })
        await recordPromise

        expect(mockRunOutsideTransaction).toHaveBeenCalled()
        const rows = await memoryDb.auditLog.findMany({})
        expect(rows).toHaveLength(1)
        expect(rows[0].action).toBe('admin.user.app.update.success')
        expect(rows[0].operatorId).toBe('admin-1')
        expect(rows[0].details).toMatchObject({ appId: 'app-1', operatorId: 'admin-1' })
    })

    it('records bind.success only AFTER runInTransaction resolves in both existing and new bind flows', async () => {
        const user = await memoryDb.user.create({
            data: { email: 'binder@example.com', username: 'binder', password: 'hash' }
        })
        const events: string[] = []

        mockRunInTransaction.mockImplementationOnce(async <T>(cb: () => Promise<T>) => {
            events.push('tx:start')
            const res = await cb()
            events.push('tx:committed')
            return res
        })
        jest.spyOn(AuditService, 'recordAudit').mockImplementation((data) => {
            events.push(`audit:${data.action}`)
        })
        ;(verifyPasswd as jest.Mock).mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { compare: true }))
        ;(findProfileListByUser as jest.Mock).mockResolvedValueOnce(structuredReturn(true, 200, 'ok', []))
        ;(createPlayer as jest.Mock).mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { uuid: 'uuid-1' }))
        ;(createProfile as jest.Mock).mockResolvedValueOnce(
            structuredReturn(true, 201, 'ok', { id: 'prof-1', userId: user.id })
        )

        const existingRes = await processExistingUserBind(
            { identifier: user.email, password: 'Password@123' },
            { uuid: 'uuid-1', name: 'Steve', needCreate: true }
        )

        expect(existingRes.status).toBe(true)
        expect(events).toEqual(['tx:start', 'tx:committed', 'audit:system.user.profile.player.bind.success'])

        events.length = 0
        mockRunInTransaction.mockImplementationOnce(async <T>(cb: () => Promise<T>) => {
            events.push('tx:start')
            const res = await cb()
            events.push('tx:committed')
            return res
        })
        ;(createPlayer as jest.Mock).mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { uuid: 'uuid-2' }))
        ;(processUserRegister as jest.Mock).mockResolvedValueOnce(
            structuredReturn(true, 201, 'ok', {
                user: { id: 'new-user-1' },
                session: { token: 'sess-1' }
            })
        )
        ;(createProfile as jest.Mock).mockResolvedValueOnce(
            structuredReturn(true, 201, 'ok', { id: 'prof-2', userId: 'new-user-1' })
        )

        const newRes = await processNewUserBind(
            { email: 'new@example.com', password: 'Password@123', OTP: '123456' },
            { uuid: 'uuid-2', name: 'Alex', needCreate: true }
        )

        expect(newRes.status).toBe(true)
        expect(events).toEqual(['tx:start', 'tx:committed', 'audit:system.user.profile.player.bind.success'])

        // 失败路径记录 bind.failed
        ;(verifyPasswd as jest.Mock).mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { compare: true }))
        ;(findProfileListByUser as jest.Mock).mockResolvedValueOnce(structuredReturn(true, 200, 'ok', []))
        ;(createProfile as jest.Mock).mockResolvedValueOnce(structuredReturn(false, 500, 'insert failed'))
        const failRes = await processExistingUserBind(
            { identifier: user.email, password: 'Password@123' },
            { uuid: 'uuid-3', name: 'Err', needCreate: false }
        )
        expect(failRes.status).toBe(false)
        expect(AuditService.recordAudit).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'system.user.profile.player.bind.failed',
                details: expect.objectContaining({ playerId: 'uuid-3', errorReason: 'insert failed' })
            })
        )
    })

    it('records system.user.session.generate.success for profileId and email flows', async () => {
        const user = await memoryDb.user.create({
            data: { email: 'sess@example.com', username: 'sessuser', password: 'hash' }
        })
        const auditSpy = jest.spyOn(AuditService, 'recordAudit').mockImplementation(() => {})
        ;(findProfileWithPlayer as jest.Mock).mockResolvedValueOnce(
            structuredReturn(true, 200, 'ok', {
                id: 'prof-s1',
                userId: user.id,
                isPrimary: true,
                player: { uuid: 'uuid-s1' }
            })
        )
        ;(createSession as jest.Mock).mockResolvedValue(
            structuredReturn(true, 200, 'ok', { token: 'tok', expiredAt: 123 })
        )

        const byProfile = await processSessionGeneration('profileId', 'prof-s1')
        expect(byProfile.status).toBe(true)
        expect(auditSpy).toHaveBeenCalledWith({
            action: 'system.user.session.generate.success',
            details: { userId: user.id, profileId: 'prof-s1' },
            userId: user.id,
            profileId: 'prof-s1'
        })

        auditSpy.mockClear()
        const byEmail = await processSessionGeneration('email', user.email)
        expect(byEmail.status).toBe(true)
        expect(auditSpy).toHaveBeenCalledWith({
            action: 'system.user.session.generate.success',
            details: { userId: user.id },
            userId: user.id
        })
    })

    it('records user.account.update.failed on missing user and weak password', async () => {
        const auditSpy = jest.spyOn(AuditService, 'recordAudit').mockImplementation(() => {})

        const missingRes = await editUser('missing-user-id', { displayName: 'New' })
        expect(missingRes.status).toBe(false)
        expect(auditSpy).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'user.account.update.failed',
                userId: 'missing-user-id'
            })
        )

        auditSpy.mockClear()
        const user = await memoryDb.user.create({
            data: { email: 'edit@example.com', username: 'edituser', password: 'hash' }
        })
        const weakRes = await editUser(user.id, { password: '123' })
        expect(weakRes.status).toBe(false)
        expect(auditSpy).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'user.account.update.failed',
                userId: user.id
            })
        )
    })

    it('drops inner success audits when bind transaction rolls back while keeping failure audits', async () => {
        ;(createPlayer as jest.Mock).mockImplementationOnce(async () => {
            AuditService.recordAudit({
                action: 'system.player.create.success',
                details: { playerId: 'uuid-rollback' }
            })
            return structuredReturn(true, 200, 'ok', { uuid: 'uuid-rollback' })
        })
        ;(processUserRegister as jest.Mock).mockImplementationOnce(async () => {
            AuditService.recordAudit({
                action: 'user.account.register.success',
                details: { userId: 'user-rollback' }
            })
            return structuredReturn(true, 201, 'ok', {
                user: { id: 'user-rollback' },
                session: { token: 'sess-rollback' }
            })
        })
        ;(createProfile as jest.Mock).mockImplementationOnce(async () => {
            AuditService.recordAudit({
                action: 'user.profile.create.failed',
                details: { userId: 'user-rollback', errorReason: 'profile conflict' },
                userId: 'user-rollback'
            })
            return structuredReturn(false, 409, 'profile conflict')
        })

        const res = await processNewUserBind(
            { email: 'rollback@example.com', password: 'Password@123', OTP: '123456' },
            { uuid: 'uuid-rollback', name: 'Rollback', needCreate: true }
        )

        expect(res.status).toBe(false)
        await new Promise<void>((resolve) => setImmediate(resolve))

        const actions = (await memoryDb.auditLog.findMany({})).map((r) => r.action)
        expect(actions).toContain('user.profile.create.failed')
        expect(actions).toContain('system.user.profile.player.bind.failed')
        expect(actions).not.toContain('system.player.create.success')
        expect(actions).not.toContain('user.account.register.success')
        expect(actions).not.toContain('system.user.profile.player.bind.success')
    })
})
