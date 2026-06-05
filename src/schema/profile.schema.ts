import z from 'zod'

export const profileIdParamsSchema = z.object({
    profile_id: z.uuid()
})

export type ProfileIdParams = z.infer<typeof profileIdParamsSchema>

export const profileChangePrimaryRequestSchema = z.object({
    profile_id: z.uuid()
})

export type ProfileChangePrimaryRequest = z.infer<typeof profileChangePrimaryRequestSchema>

export const profileSelectRequestSchema = z.object({
    ticket: z.string().max(256),
    profile_id: z.uuid()
})

export type ProfileSelectRequest = z.infer<typeof profileSelectRequestSchema>

export const profileAuthorizeAppRequestSchema = z.object({
    ticket: z.string().max(256),
    profile_id: z.uuid(),
    redirect_url: z.url().optional()
})

export type ProfileAuthorizeAppRequest = z.infer<typeof profileAuthorizeAppRequestSchema>

export const profileSelectFetchListRequestSchema = z.object({
    ticket: z.string().max(256)
})

export type ProfileSelectFetchListRequest = z.infer<typeof profileSelectFetchListRequestSchema>
