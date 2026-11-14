import z from 'zod'

// ============================================================
// 通用 App 数据结构
// ============================================================

export const appItemSchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    app_icon: z.string().nullable(),
    app_url: z.string().nullable(),
    callback_urls: z.array(z.string()),
    status: z.enum(['active', 'inactive', 'suspended', 'deleted']),
    subject_type: z.enum(['user', 'profile']),
    pairwise: z.boolean(),
    scopes: z.array(z.string()),
    is_internal: z.boolean(),
    created_at: z.date(),
    updated_at: z.date(),
    deleted_at: z.date().nullable(),
    created_by_user_id: z.string().nullable()
})

export type AppItem = z.infer<typeof appItemSchema>

// ============================================================
// GET /api/v1/app/list
// ============================================================

export const appListResponseSchema = z.object({
    apps: z.array(appItemSchema)
})

export type AppListResponse = z.infer<typeof appListResponseSchema>

// ============================================================
// GET /api/v1/app/:appId
// ============================================================

export const appReadResponseSchema = appItemSchema

export type AppReadResponse = z.infer<typeof appReadResponseSchema>

// ============================================================
// POST /api/v1/app/create
// ============================================================

export const appCreateResponseSchema = z.object({
    app_id: z.string(),
    secret: z.string()
})

export type AppCreateResponse = z.infer<typeof appCreateResponseSchema>

// ============================================================
// POST /api/v1/app/:appId/rotate-secret
// ============================================================

export const appRotateSecretResponseSchema = z.object({
    app_id: z.string(),
    new_secret: z.string()
})

export type AppRotateSecretResponse = z.infer<typeof appRotateSecretResponseSchema>

// ============================================================
// DELETE /api/v1/app/:appId
// ============================================================

export const appDeleteResponseSchema = z
    .object({
        sent_otp: z.boolean().optional()
    })
    .nullable()

export type AppDeleteResponse = z.infer<typeof appDeleteResponseSchema>

// ============================================================
// PATCH /api/v1/app/:appId/edit
// ============================================================

export const appEditResponseSchema = z.null()

export type AppEditResponse = z.infer<typeof appEditResponseSchema>

// ============================================================
// POST /api/v1/app/:appId/transfer
// ============================================================

export const appTransferResponseSchema = z.null()

export type AppTransferResponse = z.infer<typeof appTransferResponseSchema>
