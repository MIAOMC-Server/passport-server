import z from 'zod'

export const ticketGenerateRequestSchema = z.object({
    redirect_url: z.url().optional()
})

export type TicketGenerateRequest = z.infer<typeof ticketGenerateRequestSchema>
