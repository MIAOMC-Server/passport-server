import { SubjectType } from '@generated/prisma/enums'
import { buildCacheKey } from '@passport-types/cache.type'
import { cache } from '@repo/cache.repo'
import { currentTimestamp, generateHex, structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'

export interface TicketData {
    appId: string
    subjectType: SubjectType
    subjectId?: string
    introspectToken?: string
    redirectUrl?: string
    expireAt: number
    isProcessed: boolean
    allowRedeem: boolean
    redeemedAt?: number
}

export const generateTicket = async (data: TicketData) => {
    logger.debug('service/ticket', 'Generating ticket')
    try {
        for (let attempt = 0; attempt < 32; attempt++) {
            const { status, data: ticket } = generateHex(64)
            if (!status || !ticket) return structuredReturn(false, 500, 'Error generating ticket')

            const structuredTicketKey = buildCacheKey('ticket.data', { ticket })

            const ttl = Math.max(data.expireAt - currentTimestamp(), 1)
            const insertResult = await cache.insertCache(structuredTicketKey, data as object, ttl, true)
            if (insertResult) {
                return structuredReturn(true, 200, 'Ticket generated successfully', ticket)
            }
            continue
        }
        return structuredReturn(false, 500, 'Too many collisions generating ticket')
    } catch (err) {
        logger.error('service/ticket', 'Error generating ticket', err)
        return structuredReturn(false, 500, 'Error generating ticket')
    }
}

export const findTicket = async (ticket: string) => {
    logger.debug('service/ticket', 'Finding ticket', { ticket: ticket.slice(0, 8) + '....' })

    try {
        const ticketData = await cache.readCache<TicketData>(buildCacheKey('ticket.data', { ticket }))
        if (!ticketData) return structuredReturn(false, 404, 'Ticket not found')

        if (ticketData.expireAt < currentTimestamp()) return structuredReturn(false, 410, 'Ticket has expired')

        return structuredReturn(true, 200, 'Ticket found successfully', ticketData)
    } catch (error) {
        logger.error('service/ticket', 'Error finding ticket', error)
        return structuredReturn(false, 500, 'Error finding ticket')
    }
}

export const revokeTicket = async (ticket: string) => {
    logger.debug('service/ticket', 'Revoking ticket', { ticket: ticket.slice(0, 8) + '....' })

    try {
        const deleteResult = await cache.removeCache(buildCacheKey('ticket.data', { ticket }))
        if (!deleteResult) return structuredReturn(false, 404, 'Ticket not found or already revoked')

        return structuredReturn(true, 200, 'Ticket revoked successfully')
    } catch (err) {
        logger.error('service/ticket', 'Error revoking ticket', err)
        return structuredReturn(false, 500, 'Error revoking ticket')
    }
}

export const editTicketData = async (ticket: string, newData: Partial<TicketData>) => {
    logger.debug('service/ticket', 'Updating ticket data', { ticket: ticket.slice(0, 8) + '....' })

    try {
        const existingDataResult = await findTicket(ticket)
        if (!existingDataResult.status || !existingDataResult.data)
            return structuredReturn(
                false,
                existingDataResult.code || 500,
                existingDataResult.message || 'Error finding ticket'
            )

        const updatedData = { ...existingDataResult.data, ...newData, expireAt: currentTimestamp() + 300 }

        const updateResult = await cache.updateCache(
            buildCacheKey('ticket.data', { ticket }),
            updatedData as object,
            300
        )
        if (!updateResult) return structuredReturn(false, 500, 'Error updating ticket data')

        return structuredReturn(true, 200, 'Ticket data updated successfully')
    } catch (err) {
        logger.error('service/ticket', 'Error updating ticket data', err)
        return structuredReturn(false, 500, 'Error updating ticket data')
    }
}
