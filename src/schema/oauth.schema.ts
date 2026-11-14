import z from 'zod'

export const oauthTicketInitializeRequestSchema = z.object({
    redirect_url: z.url()
})

export type OAuthTicketInitializeRequest = z.infer<typeof oauthTicketInitializeRequestSchema>

export const oauthTicketRedeemRequestSchema = z.object({
    ticket: z.string().max(256)
})

export type OAuthTicketRedeemRequest = z.infer<typeof oauthTicketRedeemRequestSchema>

export const oauthSubjectsQuerySchema = z.object({
    ticket: z.string().max(256)
})

export type OAuthSubjectsQuery = z.infer<typeof oauthSubjectsQuerySchema>

export const oauthConsentRequestSchema = z.object({
    ticket: z.string().max(256),
    subject_id: z.string().max(128)
})

export type OAuthConsentRequest = z.infer<typeof oauthConsentRequestSchema>

export const oauthAuthorizeRequestSchema = z.object({
    ticket: z.string().max(256),
    subject_id: z.string().max(128)
})

export type OAuthAuthorizeRequest = z.infer<typeof oauthAuthorizeRequestSchema>

export const oauthIntrospectRequireRequestSchema = z.object({
    required: z.enum(['email', 'real_id'])
})

export type OAuthIntrospectRequireRequest = z.infer<typeof oauthIntrospectRequireRequestSchema>
