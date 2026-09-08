import z from 'zod'

export const appInitializeTicketRequestSchema = z.object({
    redirect_url: z.url()
})

export type AppInitializeTicketRequest = z.infer<typeof appInitializeTicketRequestSchema>

export const appRedeemTicketRequestSchema = z.object({
    ticket: z.string().max(256)
})

export type AppRedeemTicketRequest = z.infer<typeof appRedeemTicketRequestSchema>

export const appCreateRequestSchema = z.object({
    name: z.string().min(1).max(100),
    description: z.string().min(1).max(500),
    url: z.url(),
    icon_url: z.url().optional(),

    scopes: z.array(z.string().max(64)).max(20),
    pairwise: z.boolean().default(true),
    callback_urls: z.array(z.url()).max(20).optional()
})

export type AppCreateRequest = z.infer<typeof appCreateRequestSchema>

export const appReadTicketQuerySchema = z.object({
    ticket: z.string().max(256)
})

export type AppReadTicketQuery = z.infer<typeof appReadTicketQuerySchema>

export const appPairwiseResolveMaskRequestSchema = z.object({
    pairwise_id: z.string().max(128)
})

export type AppPairwiseResolveMaskRequest = z.infer<typeof appPairwiseResolveMaskRequestSchema>

export const appEditRequestSchema = z.object({
    app_patch: z
        .object({
            name: z.string().min(1).max(100).optional(),
            description: z.string().min(1).max(500).optional(),
            icon_url: z.url().optional(),
            app_url: z.url().optional(),
            callback_urls: z.array(z.url()).max(20).optional()
        })
        .refine((obj) => Object.keys(obj).length > 0, {
            message: 'app_patch must contain at least one field'
        })
})

export type AppEditRequest = z.infer<typeof appEditRequestSchema>

export const appTransferRequestSchema = z.object({
    target: z
        .object({
            type: z.enum(['email', 'userId']),
            value: z.string().max(256).toLowerCase()
        })
        .refine(
            (target) => {
                if (target.type === 'email') {
                    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target.value)
                }
                return true
            },
            { message: 'Invalid email format for email type target' }
        ),
    password: z.string().min(8).max(64).regex(/^\S+$/, 'Password must not contain spaces')
})

export type AppTransferRequest = z.infer<typeof appTransferRequestSchema>

export const appDeleteRequestSchema = z.object({
    otp: z.string().max(16).optional()
})

export type AppDeleteRequest = z.infer<typeof appDeleteRequestSchema>
