import { appItemSchema } from '@schema/api/app/response.schema'
import z from 'zod'

// ============================================================
// 通用分页 & 实体数据结构
// ============================================================

const paginatedResponseOf = <T extends z.ZodTypeAny>(itemSchema: T) =>
    z.object({
        items: z.array(itemSchema),
        total: z.number(),
        offset: z.number(),
        limit: z.number()
    })

const userStatusEnum = z.enum(['active', 'inactive', 'suspended', 'banned'])
const userGlobalRoleEnum = z.enum(['member', 'moderator', 'staff', 'owner'])
const profileStatusEnum = z.enum(['active', 'inactive', 'suspended', 'banned'])

export const adminSafeUserSchema = z.object({
    id: z.string(),
    status: userStatusEnum,
    status_reason: z.string().nullable(),
    email: z.string(),
    username: z.string(),
    display_name: z.string(),
    global_role: userGlobalRoleEnum,
    user_options: z.unknown(),
    created_at: z.date(),
    updated_at: z.date(),
    last_login_at: z.date().nullable(),
    deleted_at: z.date().nullable()
})

export const adminPlayerSchema = z.object({
    id: z.string(),
    uuid: z.string(),
    player_name: z.string(),
    role: z.enum(['member', 'moderator', 'staff', 'owner']),
    created_at: z.date(),
    updated_at: z.date()
})

export const adminProfileBaseSchema = z.object({
    id: z.string(),
    status: profileStatusEnum,
    status_reason: z.string().nullable(),
    user_id: z.string(),
    player_id: z.string().nullable(),
    is_primary: z.boolean(),
    created_at: z.date(),
    updated_at: z.date(),
    deleted_at: z.date().nullable()
})

// ============================================================
// GET /api/v1/admin/overview
// ============================================================

export const adminOverviewResponseSchema = z.object({
    users: z.object({
        total: z.number(),
        by_status: z.object({
            active: z.number(),
            inactive: z.number(),
            suspended: z.number(),
            banned: z.number()
        })
    }),
    profiles: z.object({
        total: z.number(),
        by_status: z.object({
            active: z.number(),
            inactive: z.number(),
            suspended: z.number(),
            banned: z.number()
        })
    }),
    players: z.object({
        total: z.number()
    }),
    apps: z.object({
        total: z.number(),
        by_status: z.object({
            active: z.number(),
            inactive: z.number(),
            suspended: z.number(),
            deleted: z.number()
        })
    }),
    audits: z.object({
        last24h: z.number(),
        security_last24h: z.number()
    }),
    cached_at: z.string()
})

export type AdminOverviewResponse = z.infer<typeof adminOverviewResponseSchema>

// ============================================================
// GET /api/v1/admin/users
// ============================================================

export const adminUserListItemSchema = adminSafeUserSchema.extend({
    count: z.object({
        profiles: z.number(),
        owned_apps: z.number()
    })
})

export const adminUsersListResponseSchema = paginatedResponseOf(adminUserListItemSchema)
export type AdminUsersListResponse = z.infer<typeof adminUsersListResponseSchema>

// ============================================================
// GET /api/v1/admin/users/:userId
// ============================================================

const adminUserAuthorizedAppRecordSchema = z.object({
    user_id: z.string(),
    app_id: z.string(),
    created_at: z.date(),
    app: z.object({
        id: z.string(),
        name: z.string(),
        description: z.string().nullable(),
        app_icon: z.string().nullable(),
        app_url: z.string().nullable()
    })
})

export const adminUserDetailResponseSchema = z.object({
    user: adminSafeUserSchema,
    profiles: z.array(
        adminProfileBaseSchema.extend({
            player: adminPlayerSchema.nullable()
        })
    ),
    owned_apps: z.array(appItemSchema),
    authorized_apps: z.array(adminUserAuthorizedAppRecordSchema)
})

export type AdminUserDetailResponse = z.infer<typeof adminUserDetailResponseSchema>

// ============================================================
// PATCH /api/v1/admin/users/:userId/status
// ============================================================

export const adminUpdateUserStatusResponseSchema = z.object({
    user: adminSafeUserSchema,
    revoked: z.object({
        sessions: z.boolean(),
        introspects: z.boolean()
    })
})

export type AdminUpdateUserStatusResponse = z.infer<typeof adminUpdateUserStatusResponseSchema>

// ============================================================
// PATCH /api/v1/admin/users/:userId/role
// ============================================================

export const adminUpdateUserRoleResponseSchema = z.object({
    user: adminSafeUserSchema,
    revoked: z.object({
        sessions: z.boolean(),
        introspects: z.boolean()
    })
})

export type AdminUpdateUserRoleResponse = z.infer<typeof adminUpdateUserRoleResponseSchema>

// ============================================================
// POST /api/v1/admin/users/:userId/revoke-sessions
// ============================================================

const revokeCountResultSchema = z
    .object({
        revoked: z.number(),
        failed: z.number()
    })
    .nullable()
    .optional()

export const adminRevokeUserSessionsResponseSchema = z.object({
    sessions: revokeCountResultSchema,
    introspects: revokeCountResultSchema
})

export type AdminRevokeUserSessionsResponse = z.infer<typeof adminRevokeUserSessionsResponseSchema>

// ============================================================
// GET /api/v1/admin/profiles
// ============================================================

export const adminProfileListItemSchema = adminProfileBaseSchema.extend({
    player: adminPlayerSchema.nullable(),
    user: z.object({
        id: z.string(),
        username: z.string(),
        email: z.string(),
        display_name: z.string(),
        status: userStatusEnum,
        global_role: userGlobalRoleEnum
    })
})

export const adminProfilesListResponseSchema = paginatedResponseOf(adminProfileListItemSchema)
export type AdminProfilesListResponse = z.infer<typeof adminProfilesListResponseSchema>

// ============================================================
// PATCH /api/v1/admin/profiles/:profileId/status
// ============================================================

export const adminUpdateProfileStatusResponseSchema = z.object({
    profile: adminProfileBaseSchema
})

export type AdminUpdateProfileStatusResponse = z.infer<typeof adminUpdateProfileStatusResponseSchema>

// ============================================================
// GET /api/v1/admin/apps
// ============================================================

export const adminAppListItemSchema = appItemSchema.extend({
    created_by: z
        .object({
            id: z.string(),
            username: z.string(),
            email: z.string(),
            display_name: z.string()
        })
        .nullable()
})

export const adminAppsListResponseSchema = paginatedResponseOf(adminAppListItemSchema)
export type AdminAppsListResponse = z.infer<typeof adminAppsListResponseSchema>

// ============================================================
// GET /api/v1/admin/apps/:appId & PATCH /api/v1/admin/apps/:appId
// ============================================================

export const adminAppDetailResponseSchema = appItemSchema
export type AdminAppDetailResponse = z.infer<typeof adminAppDetailResponseSchema>

export const adminUpdateAppResponseSchema = appItemSchema.nullable()
export type AdminUpdateAppResponse = z.infer<typeof adminUpdateAppResponseSchema>

// ============================================================
// POST /api/v1/admin/apps/:appId/delete
// ============================================================

export const adminDeleteAppResponseSchema = z.object({
    app_id: z.string(),
    reason: z.string()
})

export type AdminDeleteAppResponse = z.infer<typeof adminDeleteAppResponseSchema>

// ============================================================
// GET /api/v1/admin/audits
// ============================================================

export const adminAuditLogItemSchema = z.object({
    id: z.number(),
    action: z.string(),
    details: z.unknown(),
    timestamp: z.date(),
    ip_address: z.string().nullable(),
    user_agent: z.string().nullable(),
    request_id: z.string().nullable(),
    user_id: z.string().nullable(),
    profile_id: z.string().nullable(),
    operator_id: z.string().nullable()
})

export const adminAuditsListResponseSchema = paginatedResponseOf(adminAuditLogItemSchema)
export type AdminAuditsListResponse = z.infer<typeof adminAuditsListResponseSchema>

// ============================================================
// GET /api/v1/admin/security-audits
// ============================================================

export const adminSecurityAuditLogItemSchema = z.object({
    id: z.number(),
    action: z.string(),
    details: z.unknown(),
    timestamp: z.date(),
    ip_address: z.string().nullable(),
    user_agent: z.string().nullable(),
    request_id: z.string().nullable()
})

export const adminSecurityAuditsListResponseSchema = paginatedResponseOf(adminSecurityAuditLogItemSchema)
export type AdminSecurityAuditsListResponse = z.infer<typeof adminSecurityAuditsListResponseSchema>

// ============================================================
// GET /api/v1/admin/site-options
// ============================================================

export const adminSiteOptionItemSchema = z.object({
    key: z.string(),
    value: z.unknown(),
    default_value: z.union([z.string(), z.boolean()]),
    is_default: z.boolean()
})

export const adminSiteOptionsListResponseSchema = z.array(adminSiteOptionItemSchema)
export type AdminSiteOptionsListResponse = z.infer<typeof adminSiteOptionsListResponseSchema>

// ============================================================
// PUT /api/v1/admin/site-options/:key
// ============================================================

export const adminUpdateSiteOptionResponseSchema = z.object({
    key: z.string(),
    value: z.union([z.string(), z.boolean()])
})

export type AdminUpdateSiteOptionResponse = z.infer<typeof adminUpdateSiteOptionResponseSchema>
