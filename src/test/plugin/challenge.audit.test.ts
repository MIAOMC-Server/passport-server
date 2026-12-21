/* eslint-disable @typescript-eslint/no-explicit-any */
import { applyTestEnvDefaults, memoryCache } from '../harness/offlineEnv'

applyTestEnvDefaults()

jest.mock('@repo/cache.repo', () => ({ cache: memoryCache }))

jest.mock('@service/audit.service', () => ({
    AuditService: {
        recordAudit: jest.fn(),
        recordSecurityLog: jest.fn()
    }
}))

jest.mock('@service/passportguard.service', () => ({
    riskyLevel: { NONE: 0, LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 },
    PassportGuard: {
        evaluateAction: jest.fn().mockResolvedValue({ allowed: true }),
        count: jest.fn(),
        clearChallengeRequirement: jest.fn().mockResolvedValue(undefined)
    }
}))

jest.mock('@util/cookie.util', () => ({
    readSecureCookie: jest.fn(),
    setSecureCookie: jest.fn(),
    clearSecureCookie: jest.fn()
}))

jest.mock('@util/logger.util', () => ({
    logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn()
    }
}))

import { verifyChallengeHandler } from '@controller/challenge.controller'
import { challengeHook } from '@plugin/hook/challenge.hook'
import { AuditService } from '@service/audit.service'
import * as challengeService from '@service/challenge.service'
import { readSecureCookie } from '@util/cookie.util'

const mockRecordSecurityLog = AuditService.recordSecurityLog as jest.MockedFunction<
    typeof AuditService.recordSecurityLog
>
const mockReadSecureCookie = readSecureCookie as jest.MockedFunction<typeof readSecureCookie>

const createMockReply = () => {
    const reply: any = {
        statusCode: 200,
        payload: null,
        raw: {
            writeHead: jest.fn(),
            end: jest.fn()
        }
    }
    reply.hijack = jest.fn()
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

describe('challenge security audit throttling', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        memoryCache.reset()
    })

    it('throttles challenge.required per IP subject within the window (including IPv6 /64 collapse)', async () => {
        mockReadSecureCookie.mockReturnValue(undefined as never)

        const req1: any = {
            url: '/api/v1/auth/login',
            method: 'POST',
            ip: '2606:2800:220:1::1',
            headers: { 'user-agent': 'jest' },
            passportGuard: { requiresChallenge: true, level: 2 }
        }
        const req2: any = {
            ...req1,
            ip: '2606:2800:220:1::99'
        }
        const reqOtherSubnet: any = {
            ...req1,
            ip: '2606:2800:220:2::1'
        }

        await challengeHook(req1, createMockReply())
        await challengeHook(req2, createMockReply())
        await challengeHook(reqOtherSubnet, createMockReply())

        expect(mockRecordSecurityLog).toHaveBeenCalledTimes(2)
        expect(mockRecordSecurityLog).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
                action: 'security.passportGuard.request.challenge.required'
            })
        )
        expect(mockRecordSecurityLog).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                action: 'security.passportGuard.request.challenge.required'
            })
        )
    })

    it('throttles challenge.failed and challenge.passed independently per IP', async () => {
        mockReadSecureCookie.mockReturnValue(undefined as never)
        const baseReq: any = {
            ip: '198.51.100.10',
            headers: { 'user-agent': 'jest' },
            body: { answer: 1 },
            passportGuard: { level: 2 }
        }

        // 两次失败只记录一条
        await verifyChallengeHandler(baseReq, createMockReply())
        await verifyChallengeHandler(baseReq, createMockReply())

        expect(mockRecordSecurityLog).toHaveBeenCalledTimes(1)
        expect(mockRecordSecurityLog).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'security.passportGuard.request.challenge.failed'
            })
        )

        // 两次成功只记录一条（且不被 failed 节流影响）
        mockReadSecureCookie.mockReturnValue('ticket-ok' as never)
        jest.spyOn(challengeService, 'verifyChallenge').mockResolvedValue({
            status: true,
            code: 200,
            message: 'ok',
            data: { passKey: 'pass-1', expiredAt: Math.floor(Date.now() / 1000) + 600 }
        })

        await verifyChallengeHandler(baseReq, createMockReply())
        await verifyChallengeHandler(baseReq, createMockReply())

        expect(mockRecordSecurityLog).toHaveBeenCalledTimes(2)
        expect(mockRecordSecurityLog).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                action: 'security.passportGuard.request.challenge.passed'
            })
        )
    })
})
