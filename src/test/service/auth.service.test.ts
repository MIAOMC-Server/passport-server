import { migrateUserPasswdHash, updateUser } from '@repo/user.repo'
import * as authService from '@service/auth.service'
import { checkPasswd, comparePasswd, dummyComparePasswd, hashPasswd } from '@service/passwd.service'
import { findUser, findUserPasswd } from '@service/user.service'
import { structuredReturn } from '@util/common.util'

jest.mock('@service/user.service', () => ({
    findUserPasswd: jest.fn(),
    findUser: jest.fn()
}))

jest.mock('@service/passwd.service', () => ({
    checkPasswd: jest.fn(),
    hashPasswd: jest.fn(),
    comparePasswd: jest.fn(),
    dummyComparePasswd: jest.fn()
}))

jest.mock('@repo/user.repo', () => ({
    updateUser: jest.fn(),
    migrateUserPasswdHash: jest.fn()
}))

jest.mock('@util/common.util', () => {
    const actual = jest.requireActual('@util/common.util')
    return {
        ...actual,
        randomDelay: jest.fn().mockResolvedValue(undefined)
    }
})

jest.mock('@util/logger.util', () => ({
    logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn()
    }
}))

const mockFindUser = findUser as jest.MockedFunction<typeof findUser>
const mockFindUserPasswd = findUserPasswd as jest.MockedFunction<typeof findUserPasswd>
const mockCheckPasswd = checkPasswd as jest.MockedFunction<typeof checkPasswd>
const mockHashPasswd = hashPasswd as jest.MockedFunction<typeof hashPasswd>
const mockComparePasswd = comparePasswd as jest.MockedFunction<typeof comparePasswd>
const mockDummyComparePasswd = dummyComparePasswd as jest.MockedFunction<typeof dummyComparePasswd>
const mockUpdateUser = updateUser as jest.MockedFunction<typeof updateUser>
const mockMigrateUserPasswdHash = migrateUserPasswdHash as jest.MockedFunction<typeof migrateUserPasswdHash>

const makeArgon2Stub = (tag = 'stored') => ['', 'argon2id', 'v=19', 'm=19456,t=2,p=1', 'mock-salt', tag].join('$')
const makeBcryptStub = (tag = 'legacy') => ['', '2b', '12', tag].join('$')

describe('auth.service', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    afterEach(() => {
        jest.restoreAllMocks()
    })

    describe('verifyPasswd', () => {
        it('returns error when user password lookup fails', async () => {
            mockFindUserPasswd.mockResolvedValueOnce(structuredReturn(false, 500, 'lookup failed'))

            const result = await authService.verifyPasswd('email', 'user@example.com', 'pass')

            expect(result).toEqual(structuredReturn(false, 500, 'lookup failed'))
        })

        it('runs dummy comparison and returns error when user password is missing', async () => {
            mockFindUserPasswd.mockResolvedValueOnce(structuredReturn(true, 404, 'not found', null))
            mockDummyComparePasswd.mockResolvedValueOnce(false)

            const result = await authService.verifyPasswd('email', 'user@example.com', 'pass')

            expect(mockDummyComparePasswd).toHaveBeenCalledWith('pass')
            expect(result.status).toBe(false)
            expect(result.code).toBe(404)
            expect(result.message).toBe('Unable to find user passwd')
        })

        it('returns invalid when comparePasswd fails with 401', async () => {
            mockFindUserPasswd.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { userId: 'user-1', password: makeArgon2Stub() })
            )
            mockComparePasswd.mockResolvedValueOnce(structuredReturn(false, 401, 'Incorrect password'))

            const result = await authService.verifyPasswd('email', 'user@example.com', 'pass')

            expect(result).toEqual(structuredReturn(false, 401, 'Invalid password'))
            expect(mockMigrateUserPasswdHash).not.toHaveBeenCalled()
        })

        it('returns success without migration when argon2 hash matches', async () => {
            mockFindUserPasswd.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { userId: 'user-1', password: makeArgon2Stub() })
            )
            mockComparePasswd.mockResolvedValueOnce(
                structuredReturn(true, 200, 'Password comparison successful', {
                    isMatch: true,
                    hashMethod: 'argon2',
                    needUpdate: false,
                    newHash: undefined
                })
            )

            const result = await authService.verifyPasswd('email', 'user@example.com', 'pass')

            expect(result).toEqual(structuredReturn(true, 200, 'Password is valid', { compare: true }))
            expect(mockMigrateUserPasswdHash).not.toHaveBeenCalled()
        })

        it('silently migrates legacy bcrypt hash via CAS update on valid login', async () => {
            const legacyHash = makeBcryptStub()
            const newHash = makeArgon2Stub('upgraded')
            mockFindUserPasswd.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { userId: 'user-1', password: legacyHash })
            )
            mockComparePasswd.mockResolvedValueOnce(
                structuredReturn(true, 200, 'Password comparison successful', {
                    isMatch: true,
                    hashMethod: 'bcrypt',
                    needUpdate: true,
                    newHash
                })
            )
            mockMigrateUserPasswdHash.mockResolvedValueOnce(
                structuredReturn(true, 200, 'Password hash migration completed', { updated: true })
            )

            const result = await authService.verifyPasswd('email', 'user@example.com', 'pass')

            expect(result).toEqual(structuredReturn(true, 200, 'Password is valid', { compare: true }))
            expect(mockMigrateUserPasswdHash).toHaveBeenCalledWith('user-1', legacyHash, newHash)
        })

        it('skips overwriting when CAS detects concurrent password update', async () => {
            const legacyHash = makeBcryptStub()
            const newHash = makeArgon2Stub('upgraded')
            mockFindUserPasswd.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { userId: 'user-1', password: legacyHash })
            )
            mockComparePasswd.mockResolvedValueOnce(
                structuredReturn(true, 200, 'Password comparison successful', {
                    isMatch: true,
                    hashMethod: 'bcrypt',
                    needUpdate: true,
                    newHash
                })
            )
            mockMigrateUserPasswdHash.mockResolvedValueOnce(
                structuredReturn(true, 200, 'Password hash migration completed', { updated: false })
            )

            const result = await authService.verifyPasswd('email', 'user@example.com', 'pass')

            expect(result).toEqual(structuredReturn(true, 200, 'Password is valid', { compare: true }))
            expect(mockMigrateUserPasswdHash).toHaveBeenCalledWith('user-1', legacyHash, newHash)
        })

        it('still succeeds login when silent migration persistence fails', async () => {
            const legacyHash = makeBcryptStub()
            const newHash = makeArgon2Stub('upgraded')
            mockFindUserPasswd.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { userId: 'user-1', password: legacyHash })
            )
            mockComparePasswd.mockResolvedValueOnce(
                structuredReturn(true, 200, 'Password comparison successful', {
                    isMatch: true,
                    hashMethod: 'bcrypt',
                    needUpdate: true,
                    newHash
                })
            )
            mockMigrateUserPasswdHash.mockRejectedValueOnce(new Error('db write failed'))

            const result = await authService.verifyPasswd('email', 'user@example.com', 'pass')

            expect(result).toEqual(structuredReturn(true, 200, 'Password is valid', { compare: true }))
        })

        it('returns error when compare throws', async () => {
            mockFindUserPasswd.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { userId: 'user-1', password: makeArgon2Stub() })
            )
            mockComparePasswd.mockRejectedValueOnce(new Error('boom'))

            const result = await authService.verifyPasswd('email', 'user@example.com', 'pass')

            expect(result).toEqual(structuredReturn(false, 500, 'Error to verify user password'))
        })

        it('verifies with username identifier', async () => {
            mockFindUserPasswd.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { userId: 'user-1', password: makeArgon2Stub() })
            )
            mockComparePasswd.mockResolvedValueOnce(
                structuredReturn(true, 200, 'Password comparison successful', {
                    isMatch: true,
                    hashMethod: 'argon2',
                    needUpdate: false,
                    newHash: undefined
                })
            )

            const result = await authService.verifyPasswd('username', 'testuser', 'pass')

            expect(result).toEqual(structuredReturn(true, 200, 'Password is valid', { compare: true }))
            expect(mockFindUserPasswd).toHaveBeenCalledWith('username', 'testuser')
        })

        it('verifies with id identifier', async () => {
            mockFindUserPasswd.mockResolvedValueOnce(
                structuredReturn(true, 200, 'ok', { userId: 'user-123', password: makeArgon2Stub() })
            )
            mockComparePasswd.mockResolvedValueOnce(
                structuredReturn(true, 200, 'Password comparison successful', {
                    isMatch: true,
                    hashMethod: 'argon2',
                    needUpdate: false,
                    newHash: undefined
                })
            )

            const result = await authService.verifyPasswd('id', 'user-123', 'pass')

            expect(result).toEqual(structuredReturn(true, 200, 'Password is valid', { compare: true }))
            expect(mockFindUserPasswd).toHaveBeenCalledWith('id', 'user-123')
        })
    })

    describe('updateUserPasswd', () => {
        it('returns error when password validation fails', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(false, 400, 'Password is too weak'))

            const result = await authService.updateUserPasswd('user-1', 'weak')

            expect(result).toEqual(structuredReturn(false, 400, 'Password is too weak'))
            expect(mockFindUser).not.toHaveBeenCalled()
        })

        it('returns error when user existence check fails', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockFindUser.mockResolvedValueOnce(structuredReturn(false, 500, 'registry error'))

            const result = await authService.updateUserPasswd('user-1', 'Strong@123')

            expect(result).toEqual(structuredReturn(false, 500, 'registry error'))
        })

        it('returns error when password hashing fails', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockFindUser.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { id: 'user-1' } as never))
            mockHashPasswd.mockResolvedValueOnce(structuredReturn(false, 500, 'hash error'))

            const result = await authService.updateUserPasswd('user-1', 'Strong@123')

            expect(result).toEqual(structuredReturn(false, 500, 'hash error'))
        })

        it('returns error when user update fails', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockFindUser.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { id: 'user-1' } as never))
            mockHashPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', 'hashed'))
            mockUpdateUser.mockResolvedValueOnce(structuredReturn(false, 500, 'update error'))

            const result = await authService.updateUserPasswd('user-1', 'Strong@123')

            expect(result).toEqual(structuredReturn(false, 500, 'update error'))
        })

        it('returns success when password update succeeds', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockFindUser.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', { id: 'user-1' } as never))
            mockHashPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok', 'hashed'))
            mockUpdateUser.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))

            const result = await authService.updateUserPasswd('user-1', 'Strong@123')

            expect(result).toEqual(structuredReturn(true, 200, 'Password updated successfully'))
            expect(mockUpdateUser).toHaveBeenCalledWith('user-1', { password: 'hashed' })
        })

        it('returns error when unexpected exception occurs', async () => {
            mockCheckPasswd.mockResolvedValueOnce(structuredReturn(true, 200, 'ok'))
            mockFindUser.mockRejectedValueOnce(new Error('boom'))

            const result = await authService.updateUserPasswd('user-1', 'Strong@123')

            expect(result).toEqual(structuredReturn(false, 500, 'Error to update user password'))
        })
    })
})
