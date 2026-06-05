import z from 'zod'

// ============================================================
// GET /api/v1/app/read-ticket
// ============================================================

const appInfoSchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    app_icon: z.string().nullable(),
    app_url: z.string().nullable(),
    scopes: z.array(z.string())
})

export const appReadTicketResponseSchema = z.object({
    app: appInfoSchema
})

export type AppReadTicketResponse = z.infer<typeof appReadTicketResponseSchema>

// ============================================================
// POST /api/v1/app/create
// ============================================================

export const appCreateResponseSchema = z.object({
    app_id: z.string(),
    secret: z.string()
})

export type AppCreateResponse = z.infer<typeof appCreateResponseSchema>

// ============================================================
// GET /api/v1/app/list
// ============================================================

const appItemSchema = z.object({
    id: z.string(),
    status: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    app_icon: z.string().nullable(),
    app_url: z.string().nullable(),
    scopes: z.array(z.string()),
    options: z.record(z.string(), z.unknown()),
    created_at: z.date(),
    updated_at: z.date(),
    created_by_user_id: z.string().nullable()
})

export type AppItem = z.infer<typeof appItemSchema>

export const appListResponseSchema = z.object({
    apps: z.array(appItemSchema)
})

export type AppListResponse = z.infer<typeof appListResponseSchema>

// ============================================================
// POST /api/v1/app/ticket/generate
// ============================================================

export const appGenerateTicketResponseSchema = z.object({
    ticket: z.string(),
    redirect_to: z.string()
})

export type AppGenerateTicketResponse = z.infer<typeof appGenerateTicketResponseSchema>

// ============================================================
// POST /api/v1/app/ticket/redeem
// ============================================================

export const appRedeemTicketResponseSchema = z.object({
    ticket_data: z.object({
        app_id: z.string(),
        user_id: z.string().optional(),
        profile_id: z.string().optional(),
        introspect_token: z.string().optional(),
        redirect_url: z.string().optional(),
        expire_at: z.number(),
        is_processed: z.boolean(),
        allow_redeem: z.boolean(),
        redeemed_at: z.number().optional()
    })
})

export type AppRedeemTicketResponse = z.infer<typeof appRedeemTicketResponseSchema>

// ============================================================
// GET /api/v1/app/introspect/redeem
// ============================================================

export const appIntrospectRedeemResponseSchema = z.object({
    introspect_data: z.object({
        app_id: z.string(),
        profile_id: z.string(),
        pairwised: z.boolean(),
        profile_name: z.string(),
        profile_role: z.string(),
        created_at: z.number(),
        expired_at: z.number(),
        is_rotate: z.boolean(),
        rotated_at: z.number().nullable(),
        need_rotate: z.boolean()
    }),
    required_data: z.record(z.string(), z.unknown())
})

export type AppIntrospectRedeemResponse = z.infer<typeof appIntrospectRedeemResponseSchema>

// ============================================================
// POST /api/v1/app/introspect/rotate
// ============================================================

export const appIntrospectRotateResponseSchema = z.object({
    introspect_token: z.string()
})

export type AppIntrospectRotateResponse = z.infer<typeof appIntrospectRotateResponseSchema>

// ============================================================
// POST /api/v1/app/:appId/rotate-secret
// ============================================================

export const appRotateSecretResponseSchema = z.object({
    app_id: z.string(),
    new_secret: z.string()
})

export type AppRotateSecretResponse = z.infer<typeof appRotateSecretResponseSchema>

// ============================================================
// GET /api/v1/app/pairwise/resolve-email
// ============================================================

export const appPairwiseResolveMaskResponseSchema = z.object({
    email: z.string()
})

export type AppPairwiseResolveMaskResponse = z.infer<typeof appPairwiseResolveMaskResponseSchema>

// ============================================================
// DELETE /api/v1/app/:appId
// ============================================================

export const appDeleteResponseSchema = z.object({
    sent_otp: z.boolean().optional()
})

export type AppDeleteResponse = z.infer<typeof appDeleteResponseSchema>

// ============================================================
// GET /api/v1/app/:appId
// ============================================================

export const appReadResponseSchema = appItemSchema

export type AppReadResponse = z.infer<typeof appReadResponseSchema>
