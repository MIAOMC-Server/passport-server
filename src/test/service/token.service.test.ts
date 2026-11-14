import { buildCacheKey } from '@passport-types/cache.type'
import { cache } from '@repo/cache.repo'
import * as tokenService from '@service/token.service'
import { currentTimestamp, generateHex, structuredReturn } from '@util/common.util'

jest.mock('@repo/cache.repo', () => ({
    cache: {
        readCache: jest.fn(),
        insertCache: jest.fn()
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

jest.mock('@util/common.util', () => {
    const actual = jest.requireActual('@util/common.util')
    return {
        ...actual,
        generateHex: jest.fn(),
        currentTimestamp: jest.fn()
    }
})

const mockedCache = cache as jest.Mocked<typeof cache>
const mockGenerateHex = generateHex as jest.MockedFunction<typeof generateHex>
const mockCurrentTimestamp = currentTimestamp as jest.MockedFunction<typeof currentTimestamp>

describe('token.service', () => {
    beforeEach(() => {
        jest.clearAllMocks()
    })

    afterEach(() => {
        jest.restoreAllMocks()
    })

    describe('generateBindToken', () => {
        it('returns token when cache insert succeeds', async () => {
            mockGenerateHex.mockReturnValueOnce({ status: true, data: 'abc123' })
            mockedCache.insertCache.mockResolvedValueOnce(true)

            const result = await tokenService.generateBindToken('uuid-1', 'player-1')

            expect(result).toEqual(structuredReturn(true, 200, 'Bind token generated successfully', 'abc123'))
            expect(mockedCache.insertCache).toHaveBeenCalledWith(
                buildCacheKey('bind.token', { token: 'abc123' }),
                expect.objectContaining({ playerUUID: 'uuid-1', playerName: 'player-1' }),
                300,
                true
            )
        })

        it('returns error when hex generation fails', async () => {
            mockGenerateHex.mockReturnValueOnce({ status: false })

            const result = await tokenService.generateBindToken('uuid-1', 'player-1')

            expect(result).toEqual(structuredReturn(false, 500, 'Error generating bind token'))
        })

        it('returns error when cache insert fails', async () => {
            mockGenerateHex.mockReturnValueOnce({ status: true, data: 'deadbeef' })
            mockedCache.insertCache.mockResolvedValueOnce(false)

            const result = await tokenService.generateBindToken('uuid-1', 'player-1')

            expect(result).toEqual(structuredReturn(false, 500, 'Error generating bind token'))
        })

        it('returns error when unexpected exception occurs', async () => {
            mockGenerateHex.mockImplementationOnce(() => {
                throw new Error('boom')
            })

            const result = await tokenService.generateBindToken('uuid-1', 'player-1')

            expect(result).toEqual(structuredReturn(false, 500, 'Error generating bind token'))
        })
    })

    describe('verifyBindToken', () => {
        it('returns invalid when cache is empty', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)

            const result = await tokenService.verifyBindToken('token-1', 'uuid-1', 'player-1')

            expect(result).toEqual(structuredReturn(false, 400, 'Invalid or expired bind token'))
        })

        it('returns mismatch when player info differs', async () => {
            mockedCache.readCache.mockResolvedValueOnce({ playerUUID: 'uuid-2', playerName: 'player-2' })

            const result = await tokenService.verifyBindToken('token-1', 'uuid-1', 'player-1')

            expect(result).toEqual(
                structuredReturn(false, 400, 'Bind token does not match the provided player UUID or player name')
            )
        })

        it('returns success when player info matches', async () => {
            mockedCache.readCache.mockResolvedValueOnce({ playerUUID: 'uuid-1', playerName: 'player-1' })

            const result = await tokenService.verifyBindToken('token-1', 'uuid-1', 'player-1')

            expect(result).toEqual(structuredReturn(true, 200, 'Bind token verified successfully'))
        })

        it('returns error when cache read throws', async () => {
            mockedCache.readCache.mockRejectedValueOnce(new Error('boom'))

            const result = await tokenService.verifyBindToken('token-1', 'uuid-1', 'player-1')

            expect(result).toEqual(structuredReturn(false, 500, 'Error verifying bind token'))
        })
    })

    describe('readBindTokenData', () => {
        it('returns not found when cache is empty', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)
            mockCurrentTimestamp.mockReturnValue(1000)

            const result = await tokenService.readBindTokenData('token-1')

            expect(result).toEqual(structuredReturn(false, 404, 'Bind token not found or expired'))
        })

        it('returns not found when token is expired', async () => {
            mockedCache.readCache.mockResolvedValueOnce({
                playerUUID: 'uuid-1',
                playerName: 'player-1',
                expiredAt: 500
            })
            mockCurrentTimestamp.mockReturnValue(1000)

            const result = await tokenService.readBindTokenData('token-1')

            expect(result).toEqual(structuredReturn(false, 404, 'Bind token not found or expired'))
        })

        it('returns token data when valid and not expired', async () => {
            const tokenData = { playerUUID: 'uuid-1', playerName: 'player-1', expiredAt: 2000 }
            mockedCache.readCache.mockResolvedValueOnce(tokenData)
            mockCurrentTimestamp.mockReturnValue(1000)

            const result = await tokenService.readBindTokenData('token-1')

            expect(result).toEqual(structuredReturn(true, 200, 'Bind token data retrieved successfully', tokenData))
        })

        it('returns error when cache read throws', async () => {
            mockedCache.readCache.mockRejectedValueOnce(new Error('boom'))
            mockCurrentTimestamp.mockReturnValue(1000)

            const result = await tokenService.readBindTokenData('token-1')

            expect(result).toEqual(structuredReturn(false, 500, 'Error reading bind token data'))
        })
    })
})
