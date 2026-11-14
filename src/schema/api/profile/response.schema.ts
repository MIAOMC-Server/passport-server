import z from 'zod'

// ============================================================
// 共用的 Profile Item 结构
// ============================================================

export const profileItemSchema = z.object({
    id: z.string(),
    status: z.string(),
    status_reason: z.string().nullable(),
    user_id: z.string(),
    player_id: z.string().nullable(),
    is_primary: z.boolean(),
    created_at: z.date(),
    player: z
        .object({
            id: z.string(),
            player_name: z.string(),
            uuid: z.string(),
            role: z.string(),
            created_at: z.date()
        })
        .nullable()
        .optional()
})

export type ProfileItem = z.infer<typeof profileItemSchema>

// ============================================================
// GET /api/v1/profile/list
// ============================================================

export const profileListResponseSchema = z.array(profileItemSchema)

export type ProfileListResponse = z.infer<typeof profileListResponseSchema>

// ============================================================
// GET /api/v1/profile/id/:profile_id
// ============================================================

export const profileDetailResponseSchema = profileItemSchema

export type ProfileDetailResponse = z.infer<typeof profileDetailResponseSchema>

// ============================================================
// PATCH /api/v1/profile/set-primary
// ============================================================

/** 切换主配置文件成功时 data 为 null */
export const profileSetPrimaryResponseSchema = z.null()

export type ProfileSetPrimaryResponse = z.infer<typeof profileSetPrimaryResponseSchema>
