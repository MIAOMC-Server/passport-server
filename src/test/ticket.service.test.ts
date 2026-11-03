import { buildCacheKey } from '@passport-types/cache.type'
import { cache } from '@repo/cache.repo'
import * as ticketService from '@service/ticket.service'
import { currentTimestamp, generateHex, structuredReturn } from '@util/common.util'

jest.mock('@repo/cache.repo', () => ({
    cache: {
        readCache: jest.fn(),
        insertCache: jest.fn(),
        updateCache: jest.fn(),
        removeCache: jest.fn()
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

const baseTicketData: ticketService.TicketData = {
    appId: 'client-1',
    redirectUrl: 'https://example.com/callback',
    userId: 'user-1',
    profileId: 'profile-1',
    expireAt: 1_000,
    isProcessed: false,
    allowRedeem: false
}

describe('ticket.service', () => {
    beforeEach(() => {
        jest.resetAllMocks()
    })

    afterEach(() => {
        jest.restoreAllMocks()
    })

    describe('generateTicket', () => {
        it('returns ticket when first attempt succeeds', async () => {
            mockGenerateHex.mockReturnValueOnce({ status: true, data: 'abc123' })
            mockCurrentTimestamp.mockReturnValue(700)
            mockedCache.insertCache.mockResolvedValueOnce(true)

            const result = await ticketService.generateTicket(baseTicketData)

            expect(result).toEqual(structuredReturn(true, 200, 'Ticket generated successfully', 'abc123'))
            expect(mockedCache.insertCache).toHaveBeenCalledWith(
                buildCacheKey('ticket.data', { ticket: 'abc123' }),
                baseTicketData,
                300,
                true
            )
        })

        it('returns error when hex generation fails', async () => {
            mockGenerateHex.mockReturnValueOnce({ status: false })

            const result = await ticketService.generateTicket(baseTicketData)

            expect(result).toEqual(structuredReturn(false, 500, 'Error generating ticket'))
        })

        it('retries on collision and succeeds on second attempt', async () => {
            mockGenerateHex.mockReturnValueOnce({ status: true, data: 'dup' })
            mockGenerateHex.mockReturnValueOnce({ status: true, data: 'unique' })
            mockCurrentTimestamp.mockReturnValue(700)
            mockedCache.insertCache.mockResolvedValueOnce(false)
            mockedCache.insertCache.mockResolvedValueOnce(true)

            const result = await ticketService.generateTicket(baseTicketData)

            expect(result).toEqual(structuredReturn(true, 200, 'Ticket generated successfully', 'unique'))
            expect(mockGenerateHex).toHaveBeenCalledTimes(2)
            expect(mockedCache.insertCache).toHaveBeenCalledWith(
                buildCacheKey('ticket.data', { ticket: 'unique' }),
                baseTicketData,
                300,
                true
            )
        })

        it('fails after exhausting collision retries', async () => {
            mockGenerateHex.mockReturnValue({ status: true, data: 'dup' })
            mockCurrentTimestamp.mockReturnValue(700)
            mockedCache.insertCache.mockResolvedValue(false)

            const result = await ticketService.generateTicket(baseTicketData)

            expect(result).toEqual(structuredReturn(false, 500, 'Too many collisions generating ticket'))
            expect(mockGenerateHex).toHaveBeenCalledTimes(32)
            expect(mockedCache.insertCache).toHaveBeenCalledTimes(32)
        })

        it('returns error when unexpected exception occurs', async () => {
            mockGenerateHex.mockImplementationOnce(() => {
                throw new Error('boom')
            })

            const result = await ticketService.generateTicket(baseTicketData)

            expect(result).toEqual(structuredReturn(false, 500, 'Error generating ticket'))
        })
    })

    describe('findTicket', () => {
        it('returns not found when cache is empty', async () => {
            mockedCache.readCache.mockResolvedValueOnce(null)

            const result = await ticketService.findTicket('missing-ticket')

            expect(result).toEqual(structuredReturn(false, 404, 'Ticket not found'))
        })

        it('returns expired when ticket is past expiry', async () => {
            mockedCache.readCache.mockResolvedValueOnce({ ...baseTicketData, expireAt: 90 })
            mockCurrentTimestamp.mockReturnValue(100)

            const result = await ticketService.findTicket('old-ticket')

            expect(result).toEqual(structuredReturn(false, 410, 'Ticket has expired'))
        })

        it('returns ticket data when valid', async () => {
            const ticketData = { ...baseTicketData, expireAt: 200 }
            mockedCache.readCache.mockResolvedValueOnce(ticketData)
            mockCurrentTimestamp.mockReturnValue(100)

            const result = await ticketService.findTicket('valid-ticket')

            expect(result).toEqual(structuredReturn(true, 200, 'Ticket found successfully', ticketData))
        })

        it('handles cache errors', async () => {
            mockedCache.readCache.mockRejectedValueOnce(new Error('redis down'))

            const result = await ticketService.findTicket('any-ticket')

            expect(result).toEqual(structuredReturn(false, 500, 'Error finding ticket'))
        })
    })

    describe('revokeTicket', () => {
        it('returns success when cache deletion succeeds', async () => {
            mockedCache.removeCache.mockResolvedValueOnce(true)

            const result = await ticketService.revokeTicket('some-ticket')

            expect(result).toEqual(structuredReturn(true, 200, 'Ticket revoked successfully'))
        })

        it('returns not found when deletion fails', async () => {
            mockedCache.removeCache.mockResolvedValueOnce(false)

            const result = await ticketService.revokeTicket('missing-ticket')

            expect(result).toEqual(structuredReturn(false, 404, 'Ticket not found or already revoked'))
        })

        it('handles cache errors gracefully', async () => {
            mockedCache.removeCache.mockRejectedValueOnce(new Error('boom'))

            const result = await ticketService.revokeTicket('any-ticket')

            expect(result).toEqual(structuredReturn(false, 500, 'Error revoking ticket'))
        })
    })

    describe('updateTicketData', () => {
        it('passes through when ticket cannot be found', async () => {
            jest.spyOn(ticketService, 'findTicket').mockResolvedValueOnce(
                structuredReturn(false, 404, 'Ticket not found')
            )

            const result = await ticketService.updateTicketData('missing', { userId: 'user-2' })

            expect(result).toEqual(structuredReturn(false, 404, 'Ticket not found'))
            expect(mockedCache.updateCache).not.toHaveBeenCalled()
        })

        it('updates ticket data and extends expiry', async () => {
            const existingTicket = { ...baseTicketData, expireAt: 1_000 }
            jest.spyOn(ticketService, 'findTicket').mockResolvedValueOnce(
                structuredReturn(true, 200, 'Ticket found successfully', existingTicket)
            )
            mockCurrentTimestamp.mockReturnValue(1_500)
            mockedCache.updateCache.mockResolvedValueOnce(true)

            const result = await ticketService.updateTicketData('t1', { profileId: 'profile-2' })

            expect(mockedCache.updateCache).toHaveBeenCalledWith(
                buildCacheKey('ticket.data', { ticket: 't1' }),
                { ...existingTicket, profileId: 'profile-2', expireAt: 1_800 },
                300
            )
            expect(result).toEqual(structuredReturn(true, 200, 'Ticket data updated successfully'))
        })

        it('returns error when cache update fails', async () => {
            const existingTicket = { ...baseTicketData, expireAt: 1_000 }
            jest.spyOn(ticketService, 'findTicket').mockResolvedValueOnce(
                structuredReturn(true, 200, 'Ticket found successfully', existingTicket)
            )
            mockCurrentTimestamp.mockReturnValue(2_000)
            mockedCache.updateCache.mockResolvedValueOnce(false)

            const result = await ticketService.updateTicketData('t2', { userId: 'user-3' })

            expect(result).toEqual(structuredReturn(false, 500, 'Error updating ticket data'))
        })

        it('returns error when cache update throws', async () => {
            const existingTicket = { ...baseTicketData, expireAt: 1_000 }
            jest.spyOn(ticketService, 'findTicket').mockResolvedValueOnce(
                structuredReturn(true, 200, 'Ticket found successfully', existingTicket)
            )
            mockCurrentTimestamp.mockReturnValue(2_000)
            mockedCache.updateCache.mockRejectedValueOnce(new Error('redis down'))

            const result = await ticketService.updateTicketData('t3', { userId: 'user-4' })

            expect(result).toEqual(structuredReturn(false, 500, 'Error updating ticket data'))
        })
    })
})
