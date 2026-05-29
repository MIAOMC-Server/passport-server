import z from 'zod'

export const appInitializeTicketRequestSchema = z.object({
    redirect_url: z.url()
})

export type AppInitializeTicketRequest = z.infer<typeof appInitializeTicketRequestSchema>

export const appRedeemTicketRequestSchema = z.object({
    ticket: z.string()
})

export type AppRedeemTicketRequest = z.infer<typeof appRedeemTicketRequestSchema>

export const appIntrospectExchangeRequestSchema = z.object({
    session_token: z.string(),
    client_name: z.string(),
    client_redirect: z.url(),
    profile_id: z.string().optional(),

    need_ticket: z.boolean().default(false)
})

export type AppIntrospectExchangeRequest = z.infer<typeof appIntrospectExchangeRequestSchema>

export const appCreateRequestSchema = z.object({
    name: z.string().min(1).max(100),
    description: z.string().max(500).optional(),
    url: z.url(),
    iconURL: z.url().optional()
})

export type AppCreateRequest = z.infer<typeof appCreateRequestSchema>

export const appReadTicketQuerySchema = z.object({
    ticket: z.string()
})

export type AppReadTicketQuery = z.infer<typeof appReadTicketQuerySchema>

export const appPairwiseResolveMaskRequestSchema = z.object({
    pairwise_id: z.string()
})

export type AppPairwiseResolveMaskRequest = z.infer<typeof appPairwiseResolveMaskRequestSchema>
