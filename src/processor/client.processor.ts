// 正逐步废弃 client processor，后续将转移到 app processor。

import { processIntrospectTokenGenerationBySession } from '@processor/introspect.processor'
import { findTicket, updateTicketData } from '@service/ticket.service'

export const processClientExchange = async (
    needTicket: boolean,
    sessionToken: string,
    clientName: string,
    clientRedirect?: string,
    profileId?: string
) => {
    const processResult = await processIntrospectTokenGenerationBySession(
        needTicket,
        sessionToken,
        clientName,
        profileId
    )

    if (
        processResult.code === 300 &&
        processResult.data &&
        typeof processResult.data === 'object' &&
        'ticket' in processResult.data &&
        clientRedirect
    ) {
        await updateTicketData(processResult.data.ticket as string, { redirect_url: clientRedirect })
    }

    return processResult
}

export const processClientTicketRedemption = async (ticket: string, clientName: string) => {
    const findResult = await findTicket(ticket)
    if (!findResult.status || !findResult.data) return findResult

    if (findResult.data.client_name !== clientName) {
        return {
            status: false,
            code: 403,
            message: 'Ticket does not belong to the specified client'
        }
    }

    return {
        status: true,
        code: 200,
        message: 'Ticket redeemed successfully',
        data: findResult.data
    }
}
