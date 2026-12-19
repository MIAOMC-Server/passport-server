import * as passwdService from '@service/passwd.service'
import { argon2 } from '@util/argon2.util'
import { structuredReturn } from '@util/common.util'
import bcrypt from 'bcryptjs'

jest.mock('@util/argon2.util', () => ({
    argon2: {
        hash: jest.fn(),
        compare: jest.fn(),
        dummyCompare: jest.fn()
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

jest.mock('bcryptjs', () => ({
    __esModule: true,
    default: {
        compare: jest.fn()
    }
}))

const mockArgon2Hash = argon2.hash as jest.MockedFunction<typeof argon2.hash>
const mockArgon2Compare = argon2.compare as jest.MockedFunction<typeof argon2.compare>
const mockArgon2DummyCompare = argon2.dummyCompare as jest.MockedFunction<typeof argon2.dummyCompare>
const mockBcryptCompare = bcrypt.compare as unknown as jest.MockedFunction<
    (passwd: string, hashed: string) => Promise<boolean>
>

describe('passwd.service', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    afterEach(() => {
        jest.restoreAllMocks()
    })

    describe('checkPasswd', () => {
        it('rejects short passwords', async () => {
            const result = await passwdService.checkPasswd('short1A')

            expect(result).toEqual(structuredReturn(false, 400, 'Invalid password length'))
        })

        it('rejects invalid characters', async () => {
            const result = await passwdService.checkPasswd('Valid@123?')

            expect(result).toEqual(
                structuredReturn(
                    false,
                    400,
                    'Invalid password characters \nOnly support letters, numbers and !@#$%^&*()_+-.='
                )
            )
        })

        it('rejects passwords with spaces', async () => {
            const result = await passwdService.checkPasswd('Valid @123')

            expect(result).toEqual(
                structuredReturn(
                    false,
                    400,
                    'Invalid password characters \nOnly support letters, numbers and !@#$%^&*()_+-.='
                )
            )
        })

        it('rejects weak passwords', async () => {
            const result = await passwdService.checkPasswd('onlylower')

            expect(result.status).toBe(false)
            expect(result.code).toBe(400)
            expect(result.message).toBe('Password is too weak')
            expect(result.data).toEqual({
                score: 1,
                lowercase: true,
                uppercase: false,
                number: false,
                unusualChar: false
            })
        })

        it('accepts strong passwords', async () => {
            const result = await passwdService.checkPasswd('Strong@123')

            expect(result.status).toBe(true)
            expect(result.code).toBe(200)
            expect(result.message).toBe('Valid password')
            expect(result.data).toEqual({
                score: 4,
                lowercase: true,
                uppercase: true,
                number: true,
                unusualChar: true
            })
        })
    })

    describe('hashPasswd', () => {
        it('returns error when password validation fails', async () => {
            jest.spyOn(passwdService, 'checkPasswd').mockResolvedValueOnce(
                structuredReturn(false, 400, 'Password is too weak')
            )

            const result = await passwdService.hashPasswd('weakpass')

            expect(result).toEqual(structuredReturn(false, 500, 'Password is too weak'))
        })

        it('returns hashed password when argon2 succeeds', async () => {
            jest.spyOn(passwdService, 'checkPasswd').mockResolvedValueOnce(
                structuredReturn(true, 200, 'Valid password', {
                    score: 4,
                    lowercase: true,
                    uppercase: true,
                    number: true,
                    unusualChar: true
                })
            )
            mockArgon2Hash.mockResolvedValueOnce('$argon2id$v=19$m=19456,t=2,p=1$salt$hash')

            const result = await passwdService.hashPasswd('Strong@123')

            expect(mockArgon2Hash).toHaveBeenCalledWith('Strong@123')
            expect(result).toEqual(
                structuredReturn(true, 200, 'Passwd hashed successfully', '$argon2id$v=19$m=19456,t=2,p=1$salt$hash')
            )
        })

        it('returns error when argon2 throws', async () => {
            jest.spyOn(passwdService, 'checkPasswd').mockResolvedValueOnce(
                structuredReturn(true, 200, 'Valid password', {
                    score: 4,
                    lowercase: true,
                    uppercase: true,
                    number: true,
                    unusualChar: true
                })
            )
            mockArgon2Hash.mockRejectedValueOnce(new Error('boom'))

            const result = await passwdService.hashPasswd('Strong@123')

            expect(result).toEqual(structuredReturn(false, 500, 'Internal hashing error'))
        })
    })

    describe('comparePasswd', () => {
        it('returns 500 for unknown hash format', async () => {
            const result = await passwdService.comparePasswd('Strong@123', 'plain-or-unknown')

            expect(result).toEqual(
                structuredReturn(false, 500, 'Unknown hashed password type, please contact the administrator')
            )
        })

        it('compares argon2 hash without requesting migration', async () => {
            const argonHash = '$argon2id$v=19$m=19456,t=2,p=1$salt$hash'
            mockArgon2Compare.mockResolvedValueOnce(true)

            const result = await passwdService.comparePasswd('Strong@123', argonHash)

            expect(mockArgon2Compare).toHaveBeenCalledWith('Strong@123', argonHash)
            expect(mockArgon2Hash).not.toHaveBeenCalled()
            expect(result).toEqual(
                structuredReturn(true, 200, 'Password comparison successful', {
                    isMatch: true,
                    hashMethod: 'argon2',
                    needUpdate: false,
                    newHash: undefined
                })
            )
        })

        it('returns 401 when argon2 hash does not match', async () => {
            mockArgon2Compare.mockResolvedValueOnce(false)

            const result = await passwdService.comparePasswd('Wrong@123', '$argon2id$v=19$m=19456,t=2,p=1$salt$hash')

            expect(result).toEqual(structuredReturn(false, 401, 'Incorrect password'))
        })

        it('compares legacy bcrypt hash and produces upgraded argon2id hash on match', async () => {
            const legacyHash = '$2b$12$legacy-hash-value'
            const upgradedHash = '$argon2id$v=19$m=19456,t=2,p=1$new$hash'
            mockBcryptCompare.mockResolvedValueOnce(true)
            mockArgon2Hash.mockResolvedValueOnce(upgradedHash)

            const result = await passwdService.comparePasswd('LegacyPass', legacyHash)

            expect(mockBcryptCompare).toHaveBeenCalledWith('LegacyPass', legacyHash)
            expect(mockArgon2Hash).toHaveBeenCalledWith('LegacyPass')
            expect(result).toEqual(
                structuredReturn(true, 200, 'Password comparison successful', {
                    isMatch: true,
                    hashMethod: 'bcrypt',
                    needUpdate: true,
                    newHash: upgradedHash
                })
            )
        })

        it('does not generate upgraded hash when legacy bcrypt does not match', async () => {
            mockBcryptCompare.mockResolvedValueOnce(false)

            const result = await passwdService.comparePasswd('WrongPass', '$2b$12$legacy-hash-value')

            expect(mockArgon2Hash).not.toHaveBeenCalled()
            expect(result).toEqual(structuredReturn(false, 401, 'Incorrect password'))
        })
    })

    describe('dummyComparePasswd', () => {
        it('delegates to argon2.dummyCompare and returns false', async () => {
            mockArgon2DummyCompare.mockResolvedValueOnce(false)

            const result = await passwdService.dummyComparePasswd('Strong@123')

            expect(mockArgon2DummyCompare).toHaveBeenCalledWith('Strong@123')
            expect(result).toBe(false)
        })
    })
})
