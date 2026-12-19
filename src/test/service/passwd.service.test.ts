import * as passwdService from '@service/passwd.service'
import { argon2 } from '@util/argon2.util'
import { structuredReturn } from '@util/common.util'
import bcrypt from 'bcryptjs'

jest.mock('@util/argon2.util', () => ({
    argon2: {
        hash: jest.fn(),
        compare: jest.fn(),
        dummyCompare: jest.fn(),
        isValidHash: jest.fn(),
        needsRehash: jest.fn()
    },
    createConcurrencyLimiter: () => ({
        run: <T>(task: () => Promise<T>) => task()
    })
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
const mockArgon2IsValidHash = argon2.isValidHash as jest.MockedFunction<typeof argon2.isValidHash>
const mockArgon2NeedsRehash = argon2.needsRehash as jest.MockedFunction<typeof argon2.needsRehash>
const mockBcryptCompare = bcrypt.compare as unknown as jest.MockedFunction<
    (passwd: string, hashed: string) => Promise<boolean>
>

const makeArgon2Stub = (tag = 'stub') => ['', 'argon2id', 'v=19', 'm=19456,t=2,p=1', 'mock-salt', tag].join('$')
const makeBcryptStub = (tag = 'stub') => ['', '2b', '12', tag].join('$')
const TEST_STRONG_PASSWORD = 'Strong@123' // ggignore
const TEST_WRONG_PASSWORD = 'Wrong@123' // ggignore
const TEST_LEGACY_PASSWORD = 'LegacyInput1' // ggignore
const TEST_LEGACY_WRONG_PASSWORD = 'WrongInput1' // ggignore

describe('passwd.service', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        mockArgon2IsValidHash.mockReturnValue(true)
        mockArgon2NeedsRehash.mockReturnValue(false)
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
            const result = await passwdService.checkPasswd(TEST_STRONG_PASSWORD)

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
            const expectedHash = makeArgon2Stub('created')
            jest.spyOn(passwdService, 'checkPasswd').mockResolvedValueOnce(
                structuredReturn(true, 200, 'Valid password', {
                    score: 4,
                    lowercase: true,
                    uppercase: true,
                    number: true,
                    unusualChar: true
                })
            )
            mockArgon2Hash.mockResolvedValueOnce(expectedHash)

            const result = await passwdService.hashPasswd(TEST_STRONG_PASSWORD)

            expect(mockArgon2Hash).toHaveBeenCalledWith(TEST_STRONG_PASSWORD)
            expect(result).toEqual(structuredReturn(true, 200, 'Passwd hashed successfully', expectedHash))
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

            const result = await passwdService.hashPasswd(TEST_STRONG_PASSWORD)

            expect(result).toEqual(structuredReturn(false, 500, 'Internal hashing error'))
        })
    })

    describe('comparePasswd', () => {
        it('returns 500 for unknown hash format', async () => {
            const result = await passwdService.comparePasswd(TEST_STRONG_PASSWORD, 'plain-or-unknown')

            expect(result).toEqual(
                structuredReturn(false, 500, 'Unknown hashed password type, please contact the administrator')
            )
        })

        it('returns 500 for corrupted or unsupported argon2 hash instead of silent 401', async () => {
            mockArgon2IsValidHash.mockReturnValueOnce(false)
            const corruptedHash = ['', 'argon2id', 'v=16', 'corrupted'].join('$')

            const result = await passwdService.comparePasswd(TEST_STRONG_PASSWORD, corruptedHash)

            expect(mockArgon2Compare).not.toHaveBeenCalled()
            expect(result).toEqual(
                structuredReturn(false, 500, 'Unknown hashed password type, please contact the administrator')
            )
        })

        it('compares argon2 hash without requesting migration when parameters match', async () => {
            const argonHash = makeArgon2Stub('current')
            mockArgon2Compare.mockResolvedValueOnce(true)
            mockArgon2NeedsRehash.mockReturnValueOnce(false)

            const result = await passwdService.comparePasswd(TEST_STRONG_PASSWORD, argonHash)

            expect(mockArgon2Compare).toHaveBeenCalledWith(TEST_STRONG_PASSWORD, argonHash)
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

        it('requests rehash when argon2 hash parameters or variant are outdated', async () => {
            const outdatedHash = makeArgon2Stub('outdated')
            const upgradedHash = makeArgon2Stub('upgraded')
            mockArgon2Compare.mockResolvedValueOnce(true)
            mockArgon2NeedsRehash.mockReturnValueOnce(true)
            mockArgon2Hash.mockResolvedValueOnce(upgradedHash)

            const result = await passwdService.comparePasswd(TEST_STRONG_PASSWORD, outdatedHash)

            expect(mockArgon2Hash).toHaveBeenCalledWith(TEST_STRONG_PASSWORD)
            expect(result).toEqual(
                structuredReturn(true, 200, 'Password comparison successful', {
                    isMatch: true,
                    hashMethod: 'argon2',
                    needUpdate: true,
                    newHash: upgradedHash
                })
            )
        })

        it('returns 401 when argon2 hash does not match', async () => {
            mockArgon2Compare.mockResolvedValueOnce(false)

            const result = await passwdService.comparePasswd(TEST_WRONG_PASSWORD, makeArgon2Stub('current'))

            expect(result).toEqual(structuredReturn(false, 401, 'Incorrect password'))
        })

        it('compares legacy bcrypt hash and produces upgraded argon2id hash on match', async () => {
            const legacyHash = makeBcryptStub('legacy')
            const upgradedHash = makeArgon2Stub('migrated')
            mockBcryptCompare.mockResolvedValueOnce(true)
            mockArgon2Hash.mockResolvedValueOnce(upgradedHash)

            const result = await passwdService.comparePasswd(TEST_LEGACY_PASSWORD, legacyHash)

            expect(mockBcryptCompare).toHaveBeenCalledWith(TEST_LEGACY_PASSWORD, legacyHash)
            expect(mockArgon2Hash).toHaveBeenCalledWith(TEST_LEGACY_PASSWORD)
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

            const result = await passwdService.comparePasswd(TEST_LEGACY_WRONG_PASSWORD, makeBcryptStub('legacy'))

            expect(mockArgon2Hash).not.toHaveBeenCalled()
            expect(result).toEqual(structuredReturn(false, 401, 'Incorrect password'))
        })
    })

    describe('dummyComparePasswd', () => {
        it('delegates to argon2.dummyCompare and returns false', async () => {
            mockArgon2DummyCompare.mockResolvedValueOnce(false)

            const result = await passwdService.dummyComparePasswd(TEST_STRONG_PASSWORD)

            expect(mockArgon2DummyCompare).toHaveBeenCalledWith(TEST_STRONG_PASSWORD)
            expect(result).toBe(false)
        })
    })
})
