/* eslint-disable @typescript-eslint/no-explicit-any */
import { processUserLogin, processUserRegister } from '@processor/auth.processor'
import { verifyPasswd } from '@service/auth.service'
import { isEmailCanSend, sendEmail, sendOTPEmail, verifyOTP } from '@service/mailer.service'
import { PassportGuard } from '@service/passportguard.service'
import { checkPasswd } from '@service/passwd.service'
import { createSession } from '@service/session.service'
import { createUser, findUser, isDataUnique, recordUserLastLogin } from '@service/user.service'
import emailTemplates from '@template/mailTemplates'
import { structuredReturn } from '@util/common.util'
import { lockOperation, unlockOperation } from '@util/lock.util'

jest.mock('@processor/introspect.processor', () => ({
    processIntrospectGeneration: jest.fn()
}))

jest.mock('@service/apps.service', () => ({
    isProfileAuthorizedThisApp: jest.fn()
}))

jest.mock('@service/profile.service', () => ({
    findPrimaryProfileByUser: jest.fn(),
    findProfile: jest.fn(),
    findProfileListByUser: jest.fn()
}))

jest.mock('@repo/cache.repo', () => ({
    cache: {}
}))

jest.mock('@util/lock.util', () => ({
    lockOperation: jest.fn(),
    unlockOperation: jest.fn()
}))

jest.mock('@service/auth.service', () => ({
    verifyPasswd: jest.fn()
}))

jest.mock('@service/passwd.service', () => ({
    checkPasswd: jest.fn()
}))

jest.mock('@service/user.service', () => ({
    createUser: jest.fn(),
    findUser: jest.fn(),
    isDataUnique: jest.fn(),
    recordUserLastLogin: jest.fn()
}))

jest.mock('@service/session.service', () => ({
    createSession: jest.fn()
}))

jest.mock('@service/mailer.service', () => ({
    sendEmail: jest.fn(),
    sendOTPEmail: jest.fn(),
    isEmailCanSend: jest.fn(),
    verifyOTP: jest.fn()
}))

jest.mock('@service/passportguard.service', () => ({
    PassportGuard: {
        evaluateAction: jest.fn(),
        count: jest.fn()
    }
}))

jest.mock('@service/audit.service', () => ({
    AuditService: {
        recordAudit: jest.fn()
    }
}))

jest.mock('@template/mailTemplates', () => ({
    default: {
        welcomeEmail: jest.fn().mockReturnValue('<html>welcome</html>')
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

const mockLockOperation = lockOperation as jest.MockedFunction<typeof lockOperation>
const mockUnlockOperation = unlockOperation as jest.MockedFunction<typeof unlockOperation>
const mockCheckPasswd = checkPasswd as jest.MockedFunction<typeof checkPasswd>
const mockCreateUser = createUser as jest.MockedFunction<typeof createUser>
const mockFindUser = findUser as jest.MockedFunction<typeof findUser>
const mockVerifyPasswd = verifyPasswd as jest.MockedFunction<typeof verifyPasswd>
const mockCreateSession = createSession as jest.MockedFunction<typeof createSession>
const mockIsEmailCanSend = isEmailCanSend as jest.MockedFunction<typeof isEmailCanSend>
const mockSendOTPEmail = sendOTPEmail as jest.MockedFunction<typeof sendOTPEmail>
const mockVerifyOTP = verifyOTP as jest.MockedFunction<typeof verifyOTP>
const mockSendEmail = sendEmail as jest.MockedFunction<typeof sendEmail>
const mockRecordUserLastLogin = recordUserLastLogin as jest.MockedFunction<typeof recordUserLastLogin>
const mockIsDataUnique = isDataUnique as jest.MockedFunction<typeof isDataUnique>

describe('auth.processor', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        // Re-setup mock implementations that may be cleared
        ;(emailTemplates as any).welcomeEmail = jest.fn().mockReturnValue('<html>welcome</html>')
        // Default: lock succeeds
        mockLockOperation.mockResolvedValue(structuredReturn(true, 200, 'Lock acquired successfully') as never)
        mockUnlockOperation.mockResolvedValue(structuredReturn(true, 200, 'Lock released successfully') as never)
        // Default: guard allows
        ;(PassportGuard.evaluateAction as jest.Mock).mockResolvedValue({ allowed: true })
    })

    describe('processUserRegister', () => {
        const validUserData = {
            email: 'test@example.com',
            password: 'Strong@123',
            username: 'testuser'
        }

        it('returns error when lock fails', async () => {
            mockLockOperation.mockResolvedValueOnce(
                structuredReturn(false, 429, 'Too many registration attempts') as never
            )

            const result = await processUserRegister(validUserData)

            expect(result.status).toBe(false)
            expect(result.code).toBe(429)
            expect(result.message).toContain('Too many registration attempts')
        })

        it('returns error when password check fails', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(false, 400, 'Password is too weak'))

            const result = await processUserRegister(validUserData)

            expect(result).toEqual(structuredReturn(false, 400, 'Password is too weak'))
        })

        it('sends OTP when no OTP is provided', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockIsDataUnique.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { isUnique: true }))
            mockIsEmailCanSend.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockSendOTPEmail.mockResolvedValueOnce(structuredReturn(true, 200, 'OTP sent'))

            const result = await processUserRegister(validUserData)

            expect(result.status).toBe(true)
            expect(result.code).toBe(202)
            expect(result.data).toEqual({ sentOTP: true })
            expect(mockSendOTPEmail).toHaveBeenCalledWith('test@example.com', 'user.register.OTP', 10, 6)
        })

        it('returns error when OTP send fails', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockIsDataUnique.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { isUnique: true }))
            mockIsEmailCanSend.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockSendOTPEmail.mockResolvedValueOnce(structuredReturn(false, 500, 'Send failed'))

            const result = await processUserRegister(validUserData)

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })

        it('returns error when guard denies OTP sending', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockIsDataUnique.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { isUnique: true }))
            mockIsEmailCanSend.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            ;(PassportGuard.evaluateAction as jest.Mock).mockResolvedValueOnce({ allowed: false })

            const result = await processUserRegister(validUserData)

            expect(result.status).toBe(false)
            expect(result.code).toBe(429)
        })

        it('returns error when OTP verification fails', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockVerifyOTP.mockResolvedValueOnce(structuredReturn(false, 400, 'Invalid OTP'))

            const result = await processUserRegister(validUserData, '123456')

            expect(result).toEqual(structuredReturn(false, 400, 'Invalid OTP'))
        })

        it('returns error when guard denies registration', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockVerifyOTP.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            ;(PassportGuard.evaluateAction as jest.Mock).mockResolvedValueOnce({ allowed: false })

            const result = await processUserRegister(validUserData, '123456')

            expect(result.status).toBe(false)
            expect(result.code).toBe(429)
            expect(result.message).toContain('Too many registration attempts')
        })

        it('returns error when user creation fails', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockVerifyOTP.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockCreateUser.mockResolvedValueOnce(structuredReturn(false, 500, 'Creation failed'))

            const result = await processUserRegister(validUserData, '123456')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })

        it('registers user successfully with OTP', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockVerifyOTP.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            ;(PassportGuard.evaluateAction as jest.Mock).mockResolvedValue({ allowed: true })
            mockCreateUser.mockResolvedValueOnce(
                structuredReturn(true, 201, 'ok', {
                    id: 'user-1',
                    email: 'test@example.com',
                    username: 'testuser',
                    globalRole: 'USER',
                    createdAt: new Date(),
                    updatedAt: new Date(),
                    lastLoginAt: null,
                    password: 'hashed',
                    status: 'ACTIVE',
                    statusReason: null,
                    displayName: 'Test User',
                    deletedAt: null
                } as any)
            )
            mockSendEmail.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockCreateSession.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { token: 'session-token', tokenData: {} as any, expiredAt: 999 })
            )

            const result = await processUserRegister(validUserData, '123456')

            expect(result.status).toBe(true)
            expect(result.code).toBe(201)
            expect(result.message).toBe('User registered successfully')
        })

        it('unlocks cache in finally block', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(false, 400, 'weak'))

            await processUserRegister(validUserData)

            expect(mockUnlockOperation).toHaveBeenCalled()
        })
    })

    describe('processUserLogin', () => {
        it('returns error when guard denies login', async () => {
            ;(PassportGuard.evaluateAction as jest.Mock).mockResolvedValueOnce({ allowed: false })

            const result = await processUserLogin('email', 'user@example.com', 'pass')

            expect(result.status).toBe(false)
            expect(result.code).toBe(429)
        })

        it('returns error when password verification fails', async () => {
            mockVerifyPasswd.mockResolvedValueOnce(structuredReturn(false, 401, 'Invalid password'))

            const result = await processUserLogin('email', 'user@example.com', 'wrongpass')

            expect(result.status).toBe(false)
            expect(result.code).toBe(401)
            expect(PassportGuard.count).toHaveBeenCalledWith('user.login.failed')
        })

        it('returns error when user not found', async () => {
            mockVerifyPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { compare: true }))
            mockFindUser.mockResolvedValueOnce(structuredReturn(false, 404, 'User not found'))

            const result = await processUserLogin('email', 'user@example.com', 'pass')

            expect(result.status).toBe(false)
            expect(result.code).toBe(404)
        })

        it('returns error when session creation fails', async () => {
            const fullUser = {
                id: 'user-1',
                username: 'testuser',
                email: 'user@example.com',
                status: 'ACTIVE'
            } as any
            ;(PassportGuard.evaluateAction as jest.Mock).mockResolvedValue({ allowed: true })
            mockVerifyPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { compare: true }))
            mockFindUser.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', fullUser))
            mockCreateSession.mockResolvedValueOnce(structuredReturn(false, 500, 'Session creation failed'))

            const result = await processUserLogin('email', 'user@example.com', 'pass')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })

        it('logs in successfully', async () => {
            const fullUser = {
                id: 'user-1',
                username: 'testuser',
                email: 'user@example.com',
                status: 'ACTIVE'
            } as any
            ;(PassportGuard.evaluateAction as jest.Mock).mockResolvedValue({ allowed: true })
            mockVerifyPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { compare: true }))
            mockFindUser.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', fullUser))
            mockCreateSession.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { token: 'session-token', tokenData: {} as any, expiredAt: 999 })
            )

            const result = await processUserLogin('email', 'user@example.com', 'pass')

            expect(result.status).toBe(true)
            expect(result.code).toBe(200)
            expect(result.message).toBe('User logged in successfully')
            expect(mockRecordUserLastLogin).toHaveBeenCalledWith('user-1')
        })

        it('returns 403 when user is not active', async () => {
            const bannedUser = {
                id: 'user-1',
                username: 'testuser',
                email: 'user@example.com',
                status: 'BANNED'
            } as any
            mockVerifyPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { compare: true }))
            mockFindUser.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', bannedUser))

            const result = await processUserLogin('email', 'user@example.com', 'pass')

            expect(result.status).toBe(false)
            expect(result.code).toBe(403)
            expect(mockCreateSession).not.toHaveBeenCalled()
            expect(mockRecordUserLastLogin).not.toHaveBeenCalled()
        })

        it('handles unexpected errors', async () => {
            mockVerifyPasswd.mockRejectedValueOnce(new Error('unexpected'))

            const result = await processUserLogin('email', 'user@example.com', 'pass')

            expect(result.status).toBe(false)
            expect(result.code).toBe(500)
        })
    })
})
