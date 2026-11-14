import * as passwdService from '@service/passwd.service'
import { structuredReturn } from '@util/common.util'
import { appConfig } from '@util/getConfig.util'
import bcrypt from 'bcrypt'

jest.mock('@util/getConfig.util', () => ({
    appConfig: jest.fn()
}))

jest.mock('@util/logger.util', () => ({
    logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn()
    }
}))

jest.mock('bcrypt', () => ({
    hash: jest.fn()
}))

const mockAppConfig = appConfig as jest.MockedFunction<typeof appConfig>
const mockBcryptHash = bcrypt.hash as unknown as jest.MockedFunction<(passwd: string, salt: number) => Promise<string>>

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

        it('returns hashed password when bcrypt succeeds', async () => {
            jest.spyOn(passwdService, 'checkPasswd').mockResolvedValueOnce(
                structuredReturn(true, 200, 'Valid password', {
                    score: 4,
                    lowercase: true,
                    uppercase: true,
                    number: true,
                    unusualChar: true
                })
            )
            mockAppConfig.mockReturnValueOnce(12)
            mockBcryptHash.mockResolvedValueOnce('hashed-value')

            const result = await passwdService.hashPasswd('Strong@123')

            expect(mockBcryptHash).toHaveBeenCalledWith('Strong@123', 12)
            expect(result).toEqual(structuredReturn(true, 200, 'Passwd hashed successfully', 'hashed-value'))
        })

        it('returns error when bcrypt throws', async () => {
            jest.spyOn(passwdService, 'checkPasswd').mockResolvedValueOnce(
                structuredReturn(true, 200, 'Valid password', {
                    score: 4,
                    lowercase: true,
                    uppercase: true,
                    number: true,
                    unusualChar: true
                })
            )
            mockAppConfig.mockReturnValueOnce(10)
            mockBcryptHash.mockRejectedValueOnce(new Error('boom'))

            const result = await passwdService.hashPasswd('Strong@123')

            expect(result).toEqual(structuredReturn(false, 500, 'Internal hashing error'))
        })
    })
})
