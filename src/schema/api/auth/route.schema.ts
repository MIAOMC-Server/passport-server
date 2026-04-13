import z from 'zod'

export const authLoginSchema = z.object({
    user: z.object({
        uid: z.string(),
        username: z.string(),
        email: z.email(),
        created_at: z.string(),
        last_login: z.string().nullable()
    }),
    session: z.object({
        expire_at: z.string(),
        is_primary: z.boolean(),
        profile: z
            .object({
                profile_uuid: z.string(),
                profile_name: z.string(),
                profile_scope: z.array(z.string()),
                is_primary: z.boolean()
            })
            .optional()
    })
})

export const authLogoutResponseSchema = z.object({
    logout_all: z.boolean().optional()
})

export type AuthLoginResponse = z.infer<typeof authLoginSchema>
export type AuthLogoutResponse = z.infer<typeof authLogoutResponseSchema>

const authMeProfileSchema = z.object({
    uuid: z.string(),
    player_name: z.string(),
    role: z.string(),
    is_primary: z.boolean(),
    created_at: z.string(),
    user_id: z.string(),
    avatar: z.url().nullable().optional()
})

export const authMeResponseSchema = z.object({
    id: z.string(),
    status: z.string(),
    status_reason: z.string().nullable(),
    email: z.email(),
    username: z.string(),
    display_name: z.string(),
    global_role: z.string(),
    created_at: z.string(),
    last_login_at: z.string().nullable(),
    session: z
        .object({
            is_primary: z.boolean(),
            profile: authMeProfileSchema.nullish()
        })
        .nullish(),
    primary_profile: authMeProfileSchema.nullish()
})

export type AuthMeResponse = z.infer<typeof authMeResponseSchema>

const authProfileItemSchema = z.object({
    uuid: z.string(),
    player_name: z.string(),
    role: z.string(),
    is_primary: z.boolean(),
    created_at: z.string(),
    status: z.string(),
    avatar: z.string().url()
})

export const authProfileListResponseSchema = z.object({
    profiles: z.array(authProfileItemSchema)
})

export type AuthProfileListResponse = z.infer<typeof authProfileListResponseSchema>

export const authProfileDetailResponseSchema = z.object({
    profile: authProfileItemSchema
})

export type AuthProfileDetailResponse = z.infer<typeof authProfileDetailResponseSchema>

export const authProfileSelectResponseSchema = z.object({
    redirect_to: z.url().optional()
})

export type AuthProfileSelectResponse = z.infer<typeof authProfileSelectResponseSchema>

// 只有修改Email才会返回OTP相关信息
export const authSettingsResponseSchema = z.object({
    OTP: z.enum(['sent'])
})

export type AuthSettingsResponse = z.infer<typeof authSettingsResponseSchema>
