import { SITE_OPTION_KEYS } from '@passport-types/siteoptions.type'
import z from 'zod'

const optionalBooleanQuery = z
    .enum(['true', 'false'])
    .transform((val) => val === 'true')
    .optional()

const paginationQueryBase = {
    offset: z.coerce.number().int().min(0).default(0),
    limit: z.coerce.number().int().min(1).max(100).default(20)
}

export const adminOverviewQuerySchema = z.object({
    refresh: optionalBooleanQuery
})
export type AdminOverviewQuery = z.infer<typeof adminOverviewQuerySchema>

export const adminUsersQuerySchema = z.object({
    ...paginationQueryBase,
    search: z.string().trim().min(1).max(128).optional(),
    status: z.enum(['active', 'inactive', 'suspended', 'banned']).optional(),
    global_role: z.enum(['member', 'moderator', 'staff', 'owner']).optional(),
    include_deleted: optionalBooleanQuery
})
export type AdminUsersQuery = z.infer<typeof adminUsersQuerySchema>

export const adminUserIdParamSchema = z.object({
    userId: z.uuid()
})
export type AdminUserIdParam = z.infer<typeof adminUserIdParamSchema>

export const adminUpdateUserStatusBodySchema = z.object({
    status: z.enum(['active', 'inactive', 'suspended', 'banned']),
    status_reason: z.string().trim().max(500).nullable().optional()
})
export type AdminUpdateUserStatusBody = z.infer<typeof adminUpdateUserStatusBodySchema>

export const adminUpdateUserRoleBodySchema = z.object({
    global_role: z.enum(['member', 'moderator', 'staff', 'owner'])
})
export type AdminUpdateUserRoleBody = z.infer<typeof adminUpdateUserRoleBodySchema>

export const adminProfilesQuerySchema = z.object({
    ...paginationQueryBase,
    user_id: z.uuid().optional(),
    status: z.enum(['active', 'inactive', 'suspended', 'banned']).optional(),
    search: z.string().trim().min(1).max(128).optional(),
    include_deleted: optionalBooleanQuery
})
export type AdminProfilesQuery = z.infer<typeof adminProfilesQuerySchema>

export const adminProfileIdParamSchema = z.object({
    profileId: z.uuid()
})
export type AdminProfileIdParam = z.infer<typeof adminProfileIdParamSchema>

export const adminUpdateProfileStatusBodySchema = z.object({
    status: z.enum(['active', 'inactive', 'suspended', 'banned']),
    status_reason: z.string().trim().max(500).nullable().optional()
})
export type AdminUpdateProfileStatusBody = z.infer<typeof adminUpdateProfileStatusBodySchema>

export const adminAppsQuerySchema = z.object({
    ...paginationQueryBase,
    search: z.string().trim().min(1).max(128).optional(),
    status: z.enum(['active', 'inactive', 'suspended', 'deleted']).optional(),
    is_internal: optionalBooleanQuery,
    owner_id: z.uuid().optional(),
    include_deleted: optionalBooleanQuery
})
export type AdminAppsQuery = z.infer<typeof adminAppsQuerySchema>

export const adminAppIdParamSchema = z.object({
    appId: z.uuid()
})
export type AdminAppIdParam = z.infer<typeof adminAppIdParamSchema>

export const adminUpdateAppBodySchema = z
    .object({
        status: z.enum(['active', 'inactive', 'suspended']).optional(),
        is_internal: z.boolean().optional(),
        name: z.string().trim().min(1).max(100).optional(),
        description: z.string().trim().min(1).max(500).optional(),
        icon_url: z
            .url({ protocol: /^https?$/ })
            .nullable()
            .optional(),
        app_url: z.url({ protocol: /^https?$/ }).optional(),
        callback_urls: z
            .array(z.url({ protocol: /^https?$/ }))
            .max(20)
            .optional(),
        scopes: z.array(z.string().max(256)).max(32).optional()
    })
    .refine((obj) => Object.keys(obj).length > 0, {
        message: 'At least one field must be provided'
    })
export type AdminUpdateAppBody = z.infer<typeof adminUpdateAppBodySchema>

export const adminDeleteAppBodySchema = z
    .object({
        reason: z.string().trim().min(1).max(500).optional()
    })
    .optional()
export type AdminDeleteAppBody = z.infer<typeof adminDeleteAppBodySchema>

export const adminAuditsQuerySchema = z.object({
    ...paginationQueryBase,
    user_id: z.uuid().optional(),
    operator_id: z.uuid().optional(),
    profile_id: z.uuid().optional(),
    action: z.string().trim().min(1).max(128).optional(),
    request_id: z.string().trim().min(1).max(128).optional(),
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional()
})
export type AdminAuditsQuery = z.infer<typeof adminAuditsQuerySchema>

export const adminSecurityAuditsQuerySchema = z.object({
    ...paginationQueryBase,
    action: z.string().trim().min(1).max(128).optional(),
    ip_address: z.string().trim().min(1).max(128).optional(),
    request_id: z.string().trim().min(1).max(128).optional(),
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional()
})
export type AdminSecurityAuditsQuery = z.infer<typeof adminSecurityAuditsQuerySchema>

export const adminSiteOptionParamSchema = z.object({
    key: z.enum(SITE_OPTION_KEYS)
})
export type AdminSiteOptionParam = z.infer<typeof adminSiteOptionParamSchema>

export const adminUpdateSiteOptionBodySchema = z.object({
    value: z.union([z.string().max(2000), z.boolean()])
})
export type AdminUpdateSiteOptionBody = z.infer<typeof adminUpdateSiteOptionBodySchema>
