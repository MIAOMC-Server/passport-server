import z from 'zod'

// ============================================================
// POST /api/v1/oauth/ticket/generate
// ============================================================

export const oauthTicketGenerateResponseSchema = z.object({
    ticket: z.string(),
    redirect_to: z.string()
})

export type OAuthTicketGenerateResponse = z.infer<typeof oauthTicketGenerateResponseSchema>

// ============================================================
// POST /api/v1/oauth/ticket/redeem
// ============================================================

export const oauthTicketRedeemResponseSchema = z.object({
    introspect_token: z.string()
})

export type OAuthTicketRedeemResponse = z.infer<typeof oauthTicketRedeemResponseSchema>

// ============================================================
// GET /api/v1/oauth/subjects
// ============================================================

export const oauthSubjectAppInfoSchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    app_icon: z.string().nullable(),
    app_url: z.string().nullable(),
    scopes: z.array(z.string())
})

export const userSubjectItemSchema = z.object({
    subject_id: z.string(),
    subject_name: z.string(),
    already_consented: z.boolean()
})

export const profileSubjectItemSchema = z.object({
    subject_id: z.string(),
    subject_name: z.string(),
    already_consented: z.boolean(),
    profile: z.object({
        player_role: z.string(),
        is_primary: z.boolean()
    })
})

export const oauthUserSubjectsSuccessResponseSchema = z
    .object({
        subject_type: z.literal('user'),
        app_info: oauthSubjectAppInfoSchema,
        subject: userSubjectItemSchema
    })
    .strict()

export const oauthProfileSubjectsSuccessResponseSchema = z
    .object({
        subject_type: z.literal('profile'),
        app_info: oauthSubjectAppInfoSchema,
        subjects: z.array(profileSubjectItemSchema)
    })
    .strict()

export const oauthSubjectsSuccessResponseSchema = z.discriminatedUnion('subject_type', [
    oauthUserSubjectsSuccessResponseSchema,
    oauthProfileSubjectsSuccessResponseSchema
])

export const oauthSubjectsElevationResponseSchema = z.object({
    need_elevation: z.boolean()
})

export const oauthSubjectsResponseSchema = z.union([
    oauthSubjectsSuccessResponseSchema,
    oauthSubjectsElevationResponseSchema
])

export type OAuthSubjectsSuccessResponse = z.infer<typeof oauthSubjectsSuccessResponseSchema>
export type OAuthSubjectsElevationResponse = z.infer<typeof oauthSubjectsElevationResponseSchema>
export type OAuthSubjectsResponse = z.infer<typeof oauthSubjectsResponseSchema>

// ============================================================
// POST /api/v1/oauth/consent
// ============================================================

export const oauthConsentResponseSchema = z.object({
    consent: z.boolean()
})

export type OAuthConsentResponse = z.infer<typeof oauthConsentResponseSchema>

// ============================================================
// POST /api/v1/oauth/authorize
// ============================================================

export const oauthAuthorizeResponseSchema = z.object({
    authorized: z.boolean(),
    redirect_to: z.string()
})

export type OAuthAuthorizeResponse = z.infer<typeof oauthAuthorizeResponseSchema>

// ============================================================
// GET /api/v1/oauth/introspect/redeem
// ============================================================

export const oauthIntrospectRedeemResponseSchema = z.object({
    introspect_data: z.record(z.string(), z.unknown()),
    required_data: z.unknown().nullable()
})

export type OAuthIntrospectRedeemResponse = z.infer<typeof oauthIntrospectRedeemResponseSchema>

// ============================================================
// POST /api/v1/oauth/introspect/require
// ============================================================

export const oauthIntrospectRequireResponseSchema = z.object({
    email: z.string().optional(),
    real_id: z.string().optional()
})

export type OAuthIntrospectRequireResponse = z.infer<typeof oauthIntrospectRequireResponseSchema>

// ============================================================
// GET /api/v1/oauth/introspect/rotate
// ============================================================

export const oauthIntrospectRotateResponseSchema = z.object({
    introspect_token: z.string()
})

export type OAuthIntrospectRotateResponse = z.infer<typeof oauthIntrospectRotateResponseSchema>
