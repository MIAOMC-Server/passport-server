import z from 'zod'

// ============================================================
// GET /api/v1/user/me
// ============================================================

const displayUserDataSchema = z.object({
    id: z.string(),
    status: z.string(),
    status_reason: z.string().nullable(),
    global_role: z.string(),
    email: z.email(),
    username: z.string(),
    display_name: z.string(),
    last_login_at: z.date().nullable(),
    created_at: z.date()
})

const playerSchema = z.object({
    id: z.string(),
    uuid: z.string(),
    player_name: z.string(),
    role: z.string(),
    created_at: z.date(),
    updated_at: z.date()
})

const profileItemSchema = z.object({
    id: z.string(),
    status: z.string(),
    status_reason: z.string().nullable(),
    user_id: z.string(),
    player_id: z.string().nullable(),
    is_primary: z.boolean(),
    created_at: z.date(),
    player: playerSchema.nullable().optional()
})

const associatedPlayerSchema = z.object({
    player_id: z.string(),
    player_name: z.string(),
    player_role: z.string()
})

const currentSessionSchema = z.object({
    profile_id: z.string(),
    is_primary: z.boolean().optional(),
    associated_player: associatedPlayerSchema.optional()
})

/** 获取当前用户信息 */
export const userMeResponseSchema = z.object({
    is_primary: z.boolean(),
    user: displayUserDataSchema,
    profiles: z.array(profileItemSchema),
    session: currentSessionSchema.nullable().optional()
})

export type UserMeResponse = z.infer<typeof userMeResponseSchema>

// ============================================================
// PATCH /api/v1/user/settings
// ============================================================

/** 更新成功 */
const userSettingsUpdatedSchema = z.object({
    updated: z.boolean()
})

/** 已发送 OTP 验证码 */
const userSettingsOTPSchema = z.object({
    sent_otp: z.boolean()
})

/** 更新用户设置返回：更新成功 或 OTP 已发送 */
export const userSettingsResponseSchema = z.union([userSettingsUpdatedSchema, userSettingsOTPSchema])

export type UserSettingsResponse = z.infer<typeof userSettingsResponseSchema>

// ============================================================
// GET /api/v1/user/me/authorization
// ============================================================

const authorizedAppItemSchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    app_icon: z.string().nullable(),
    app_url: z.string().nullable(),
    authorized_at: z.date()
})

const profileSubjectAuthorizationsSchema = z.object({
    subject_type: z.literal('profile'),
    subject_id: z.string(),
    profile: z.object({
        id: z.string(),
        status: z.string(),
        player_name: z.string().optional(),
        player_role: z.string().optional(),
        is_primary: z.boolean()
    }),
    authorized_apps: z.array(authorizedAppItemSchema)
})

const userSubjectAuthorizationsSchema = z.object({
    subject_type: z.literal('user'),
    subject_id: z.string(),
    user: z.object({
        id: z.string(),
        status: z.string(),
        username: z.string(),
        global_role: z.string()
    }),
    authorized_apps: z.array(authorizedAppItemSchema)
})

export const subjectAuthorizationsSchema = z.discriminatedUnion('subject_type', [
    profileSubjectAuthorizationsSchema,
    userSubjectAuthorizationsSchema
])

export const userAuthorizedAppsResponseSchema = z.array(subjectAuthorizationsSchema)

export type UserAuthorizedAppsResponse = z.infer<typeof userAuthorizedAppsResponseSchema>
export type AuthorizedAppItem = z.infer<typeof authorizedAppItemSchema>
export type SubjectAuthorizations = z.infer<typeof subjectAuthorizationsSchema>

// ============================================================
// POST /api/v1/user/me/authorization/revoke
// ============================================================

export const userRevokeAuthorizedAppResponseSchema = z.object({
    revoked: z.boolean(),
    is_record_exist: z.boolean()
})

export type UserRevokeAuthorizedAppResponse = z.infer<typeof userRevokeAuthorizedAppResponseSchema>

// ============================================================
// GET /api/v1/user/me/activities
// ============================================================

const userActivityProfileSchema = z.object({
    id: z.string(),
    player_name: z.string().nullable(),
    player_uuid: z.string().nullable()
})

export const userActivityItemSchema = z.object({
    id: z.number(),
    category: z.enum(['auth']),
    action: z.enum(['user.account.login.success', 'user.verifier.login.success']),
    method: z.enum(['password', 'verifier']), // ggignore
    timestamp: z.date(),
    ip_address: z.string().nullable(),
    user_agent: z.string().nullable(),
    profile: userActivityProfileSchema.nullable()
})

export const userActivitiesResponseSchema = z.object({
    items: z.array(userActivityItemSchema),
    total: z.number(),
    offset: z.number(),
    limit: z.number()
})

export type UserActivityItemResponse = z.infer<typeof userActivityItemSchema>
export type UserActivitiesResponse = z.infer<typeof userActivitiesResponseSchema>
