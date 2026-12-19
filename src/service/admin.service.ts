import { AppStatus, ProfileStatus, UserGlobalRole, UserStatus } from '@generated/prisma/enums'
import { AppScope } from '@passport-types/appScopes.type'
import { AuditValue, RecordChange } from '@passport-types/audit.type'
import { buildCacheKey } from '@passport-types/cache.type'
import { SITE_OPTION_DEFAULTS, SiteOptions, SiteOptionValue } from '@passport-types/siteoptions.type'
import { readAdminOverviewStats } from '@repo/admin.repo'
import { ReadAppListFilters, UpdateAppParams } from '@repo/app.repo'
import { ReadAuditLogListFilters } from '@repo/audit.repo'
import { ReadSecurityAuditLogListFilters } from '@repo/audit.security.repo'
import { cache } from '@repo/cache.repo'
import { readProfile, readProfileDetail, ReadProfileListFilters } from '@repo/profile.repo'
import { readUser, ReadUserListFilters, updateUser } from '@repo/user.repo'
import {
    editApp,
    findApp,
    findAppList,
    findAppListByUser,
    findProfileAuthorizedList,
    findUserAuthorizedList,
    removeApp
} from '@service/app.service'
import { AuditService } from '@service/audit.service'
import { revokeAllIntrospectsForUser } from '@service/introspect.service'
import { editProfile, findProfileList, findProfileListByUser } from '@service/profile.service'
import { revokeAllSessionsForUser, SessionData } from '@service/session.service'
import { editSiteOption, findAllSiteOptions } from '@service/site.service'
import { findUserList } from '@service/user.service'
import { AppIdentityScopeHelper } from '@util/appScopeHelper.util'
import { normalizeCallbackUrls, structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

const ROLE_RANK: Record<UserGlobalRole, number> = {
    member: 0,
    moderator: 1,
    staff: 2,
    owner: 3
}

const ADMIN_OVERVIEW_CACHE_TTL_SECONDS = 60 * 60

/**
 * 顺序撤销用户全部 Session 与 Introspect。
 *
 * `revokeAllSessionsForUser` 在存在 Session 时已经级联撤销 Introspect（并各自写审计），
 * 因此这里不能 `Promise.all` 并发调用：两路会同时读到同一个集合，造成重复撤销和重复审计。
 * 顺序执行时，第二步只兜底“没有 Session 但仍有 Introspect”的情况（此时 Session 侧会提前返回，不会级联）。
 */
const isFullyRevoked = (res: { status: boolean; data?: { failed?: number } | null }) =>
    res.status && (res.data?.failed ?? 0) === 0

const revokeUserCredentials = async (userId: string) => {
    const sessionRes = await revokeAllSessionsForUser(userId)
    const introspectRes = await revokeAllIntrospectsForUser(userId)
    return {
        sessionRes,
        introspectRes,
        sessionsRevoked: isFullyRevoked(sessionRes),
        introspectsRevoked: isFullyRevoked(introspectRes)
    }
}

const checkOperatorHierarchy = (
    operator: Pick<SessionData, 'userId' | 'globalRole'>,
    target: { id: string; globalRole: UserGlobalRole }
) => {
    if (operator.userId === target.id) {
        return structuredReturn(false, 403, 'You cannot perform this action on your own account')
    }
    if (ROLE_RANK[operator.globalRole] <= ROLE_RANK[target.globalRole]) {
        return structuredReturn(false, 403, 'Insufficient role privileges to operate on this user')
    }
    return structuredReturn(true, 200, 'Allowed')
}

const validateSiteOptionValue = (key: SiteOptions, value: AuditValue): string | null => {
    const expectedType = typeof SITE_OPTION_DEFAULTS[key]
    if (typeof value !== expectedType) {
        return `Invalid value type for ${key}: expected ${expectedType}`
    }

    if (typeof value === 'string') {
        switch (key) {
            case 'site.brand.title':
                if (value.length > 100) return 'site.brand.title must be at most 100 characters'
                break
            case 'site.brand.description':
                if (value.length > 500) return 'site.brand.description must be at most 500 characters'
                break
            case 'site.brand.announcement':
                if (value.length > 2000) return 'site.brand.announcement must be at most 2000 characters'
                break
            case 'site.landing.heroSubtitle':
                if (value.length > 100) return 'site.landing.heroSubtitle must be at most 100 characters'
                break
            case 'site.landing.heroTitle':
                if (value.length > 100) return 'site.landing.heroTitle must be at most 100 characters'
                break
            case 'site.landing.heroDescription':
                if (value.length > 500) return 'site.landing.heroDescription must be at most 500 characters'
                break
            case 'site.brand.logoUrl': {
                if (value.length > 2000) return 'site.brand.logoUrl must be at most 2000 characters'
                if (value !== '') {
                    try {
                        const parsed = new URL(value)
                        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
                            return 'site.brand.logoUrl must use http or https protocol'
                        }
                    } catch {
                        return 'site.brand.logoUrl must be a valid URL or empty string'
                    }
                }
                break
            }
        }
    }

    return null
}

export type AdminOverviewStats = NonNullable<Awaited<ReturnType<typeof readAdminOverviewStats>>['data']>
export type AdminOverviewData = AdminOverviewStats & { cachedAt: string }

export const adminFindOverview = async (forceRefresh: boolean = false) => {
    logger.debug('service/admin', 'Finding admin overview', { forceRefresh })
    const cacheKey = buildCacheKey('admin.overview', {})

    try {
        if (!forceRefresh) {
            const cached = await cache.readCache<AdminOverviewData>(cacheKey)
            if (cached) {
                return structuredReturn(true, 200, 'Admin overview stats retrieved successfully (cache)', cached)
            }
        }

        const statsResult = await readAdminOverviewStats()
        if (!statsResult.status || !statsResult.data)
            return structuredReturn(
                false,
                statsResult.code || 500,
                statsResult.message || 'Error finding admin overview'
            )

        const payload: AdminOverviewData = {
            ...statsResult.data,
            cachedAt: new Date().toISOString()
        }

        void cache.insertCache(cacheKey, payload, ADMIN_OVERVIEW_CACHE_TTL_SECONDS)

        return structuredReturn(true, 200, 'Admin overview stats retrieved successfully', payload)
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error finding admin overview')
    }
}

export interface AdminUserListParams extends ReadUserListFilters {
    offset: number
    limit: number
    includeDeleted?: boolean
}

export const adminFindUserList = async (params: AdminUserListParams) => {
    logger.debug('service/admin', 'Finding admin user list', params)
    try {
        const { offset, limit, includeDeleted = false, search, status, globalRole } = params
        return await findUserList(offset, limit, includeDeleted, { search, status, globalRole })
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error listing users')
    }
}

export const adminFindUserDetail = async (userId: string) => {
    logger.debug('service/admin', 'Finding admin user detail', { userId })
    try {
        const userResult = await readUser('id', userId)
        if (!userResult.status || !userResult.data) {
            return structuredReturn(false, userResult.code || 404, userResult.message || 'User not found')
        }

        const [profilesResult, ownedAppsResult, authorizedAppsResult] = await Promise.all([
            findProfileListByUser(userId),
            findAppListByUser(userId, 0, 100),
            findUserAuthorizedList(userId)
        ])

        return structuredReturn(true, 200, 'User detail retrieved successfully', {
            user: userResult.data,
            profiles: profilesResult.status && profilesResult.data ? profilesResult.data : [],
            ownedApps: ownedAppsResult.status && ownedAppsResult.data ? ownedAppsResult.data : [],
            authorizedApps: authorizedAppsResult.status && authorizedAppsResult.data ? authorizedAppsResult.data : []
        })
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error getting user detail')
    }
}

export const adminEditUserStatus = async (
    operator: Pick<SessionData, 'userId' | 'globalRole'>,
    targetUserId: string,
    status: UserStatus,
    statusReason?: string | null
) => {
    logger.debug('service/admin', 'Editing admin user status', {
        operatorId: operator.userId,
        targetUserId,
        status
    })

    try {
        const targetResult = await readUser('id', targetUserId)
        if (!targetResult.status || !targetResult.data) {
            return structuredReturn(false, targetResult.code || 404, targetResult.message || 'User not found')
        }

        const targetUser = targetResult.data
        const hierarchyCheck = checkOperatorHierarchy(operator, targetUser)
        if (!hierarchyCheck.status) return hierarchyCheck

        const nextStatusReason =
            statusReason !== undefined ? statusReason : status === UserStatus.active ? null : targetUser.statusReason

        const updateResult = await updateUser(targetUserId, {
            status,
            statusReason: nextStatusReason,
            updatedAt: new Date()
        })
        if (!updateResult.status || !updateResult.data) {
            return structuredReturn(false, updateResult.code || 500, updateResult.message || 'Failed to update user')
        }

        const changes: RecordChange = {
            status: { former: targetUser.status, current: status },
            statusReason: { former: targetUser.statusReason ?? null, current: nextStatusReason ?? null }
        }

        AuditService.recordAudit({
            action: 'user.account.update.success',
            details: {
                userId: targetUserId,
                changes
            },
            userId: targetUserId
        })

        let sessionsRevoked = false
        let introspectsRevoked = false
        if (status !== UserStatus.active) {
            const revoked = await revokeUserCredentials(targetUserId)
            sessionsRevoked = revoked.sessionsRevoked
            introspectsRevoked = revoked.introspectsRevoked
        }

        return structuredReturn(true, 200, 'User status updated successfully', {
            user: updateResult.data,
            revoked: {
                sessions: sessionsRevoked,
                introspects: introspectsRevoked
            }
        })
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error updating user status')
    }
}

export const adminEditUserRole = async (
    operator: Pick<SessionData, 'userId' | 'globalRole'>,
    targetUserId: string,
    globalRole: UserGlobalRole
) => {
    logger.debug('service/admin', 'Editing admin user role', {
        operatorId: operator.userId,
        targetUserId,
        globalRole
    })

    try {
        if (operator.globalRole !== UserGlobalRole.owner) {
            return structuredReturn(false, 403, 'Only owner can update user global role')
        }

        if (globalRole === UserGlobalRole.owner) {
            return structuredReturn(false, 403, 'Cannot assign owner role via admin API')
        }

        const targetResult = await readUser('id', targetUserId)
        if (!targetResult.status || !targetResult.data) {
            return structuredReturn(false, targetResult.code || 404, targetResult.message || 'User not found')
        }

        const targetUser = targetResult.data
        const hierarchyCheck = checkOperatorHierarchy(operator, targetUser)
        if (!hierarchyCheck.status) return hierarchyCheck

        const updateResult = await updateUser(targetUserId, {
            globalRole,
            updatedAt: new Date()
        })
        if (!updateResult.status || !updateResult.data) {
            return structuredReturn(
                false,
                updateResult.code || 500,
                updateResult.message || 'Failed to update user role'
            )
        }

        AuditService.recordAudit({
            action: 'user.account.update.success',
            details: {
                userId: targetUserId,
                changes: {
                    globalRole: { former: targetUser.globalRole, current: globalRole }
                }
            },
            userId: targetUserId
        })

        // 角色变更后撤销旧 Session 与 Introspect，确保降级立即生效且提权重新登录获取最新权限
        const { sessionsRevoked, introspectsRevoked } = await revokeUserCredentials(targetUserId)

        return structuredReturn(true, 200, 'User role updated successfully', {
            user: updateResult.data,
            revoked: {
                sessions: sessionsRevoked,
                introspects: introspectsRevoked
            }
        })
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error updating user role')
    }
}

export const adminRevokeUserSessions = async (
    operator: Pick<SessionData, 'userId' | 'globalRole'>,
    targetUserId: string
) => {
    logger.debug('service/admin', 'Revoking admin user sessions', {
        operatorId: operator.userId,
        targetUserId
    })

    try {
        const targetResult = await readUser('id', targetUserId)
        if (!targetResult.status || !targetResult.data) {
            return structuredReturn(false, targetResult.code || 404, targetResult.message || 'User not found')
        }

        const hierarchyCheck = checkOperatorHierarchy(operator, targetResult.data)
        if (!hierarchyCheck.status) return hierarchyCheck

        const { sessionRes, introspectRes } = await revokeUserCredentials(targetUserId)

        if (!sessionRes.status && !introspectRes.status) {
            return structuredReturn(false, 500, 'Failed to revoke user sessions and introspects')
        }

        return structuredReturn(true, 200, 'User sessions revoked successfully', {
            sessions: sessionRes.status ? sessionRes.data : null,
            introspects: introspectRes.status ? introspectRes.data : null
        })
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error revoking user sessions')
    }
}

export interface AdminProfileListParams extends ReadProfileListFilters {
    offset: number
    limit: number
}

export const adminFindProfileList = async (params: AdminProfileListParams) => {
    logger.debug('service/admin', 'Finding admin profile list', params)
    try {
        const { offset, limit, ...filters } = params
        return await findProfileList(offset, limit, filters)
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error listing profiles')
    }
}

export const adminFindProfileDetail = async (profileId: string) => {
    logger.debug('service/admin', 'Finding admin profile detail', { profileId })
    try {
        const profileResult = await readProfileDetail(profileId)
        if (!profileResult.status || !profileResult.data) {
            return structuredReturn(false, profileResult.code || 404, profileResult.message || 'Profile not found')
        }

        const authorizedAppsResult = await findProfileAuthorizedList(false, profileId)

        return structuredReturn(true, 200, 'Profile detail retrieved successfully', {
            profile: profileResult.data,
            authorizedApps: authorizedAppsResult.status && authorizedAppsResult.data ? authorizedAppsResult.data : []
        })
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error getting profile detail')
    }
}

export const adminEditProfileStatus = async (
    operator: Pick<SessionData, 'userId' | 'globalRole'>,
    profileId: string,
    status: ProfileStatus,
    statusReason?: string | null
) => {
    logger.debug('service/admin', 'Editing admin profile status', {
        operatorId: operator.userId,
        profileId,
        status
    })

    try {
        const profileResult = await readProfile('id', profileId)
        if (!profileResult.status || !profileResult.data) {
            return structuredReturn(false, profileResult.code || 404, profileResult.message || 'Profile not found')
        }

        const profile = profileResult.data
        const ownerResult = await readUser('id', profile.userId)
        if (!ownerResult.status || !ownerResult.data) {
            return structuredReturn(
                false,
                ownerResult.code === 200 ? 404 : ownerResult.code || 404,
                ownerResult.message || 'Profile owner not found'
            )
        }

        const hierarchyCheck = checkOperatorHierarchy(operator, ownerResult.data)
        if (!hierarchyCheck.status) return hierarchyCheck

        const nextStatusReason =
            statusReason !== undefined ? statusReason : status === ProfileStatus.active ? null : profile.statusReason

        const editResult = await editProfile(profileId, {
            status,
            statusReason: nextStatusReason
        })
        if (!editResult.status || !editResult.data) {
            return structuredReturn(false, editResult.code || 500, editResult.message || 'Failed to update profile')
        }

        AuditService.recordAudit({
            action: 'user.profile.update.success',
            details: {
                profileId,
                changes: {
                    status: { former: profile.status, current: status },
                    statusReason: { former: profile.statusReason ?? null, current: nextStatusReason ?? null }
                }
            },
            userId: profile.userId,
            profileId
        })

        return structuredReturn(true, 200, 'Profile status updated successfully', {
            profile: editResult.data
        })
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error updating profile status')
    }
}

export interface AdminAppListParams extends ReadAppListFilters {
    offset: number
    limit: number
}

export const adminFindAppList = async (params: AdminAppListParams) => {
    logger.debug('service/admin', 'Finding admin app list', params)
    try {
        const { offset, limit, ...filters } = params
        return await findAppList(offset, limit, filters)
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error listing apps')
    }
}

export const adminFindAppDetail = async (appId: string) => {
    logger.debug('service/admin', 'Finding admin app detail', { appId })
    try {
        const appResult = await findApp(appId)
        if (!appResult.status || !appResult.data) {
            return structuredReturn(false, appResult.code || 404, appResult.message || 'App not found')
        }

        return structuredReturn(true, 200, 'App detail retrieved successfully', appResult.data)
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error getting app detail')
    }
}

export interface AdminEditAppPatch {
    status?: Exclude<AppStatus, 'deleted'>
    isInternal?: boolean
    name?: string
    description?: string
    iconURL?: string | null
    appURL?: string
    callbackUrls?: string[]
    scopes?: string[]
}

const checkAppOperatorPermission = async (
    operator: Pick<SessionData, 'userId' | 'globalRole'>,
    app: { isInternal: boolean; createdByUserId: string | null },
    modifyingInternalFlag: boolean = false
) => {
    if (app.isInternal || modifyingInternalFlag || !app.createdByUserId) {
        if (operator.globalRole !== UserGlobalRole.owner) {
            return structuredReturn(false, 403, 'Only owner can modify internal or ownerless apps')
        }
        return structuredReturn(true, 200, 'Allowed')
    }

    // owner 可以管理自己名下的应用；若目标应用归属其他用户，仍校验层级（防止同级 owner 互操作）
    if (operator.globalRole === UserGlobalRole.owner && app.createdByUserId === operator.userId) {
        return structuredReturn(true, 200, 'Allowed')
    }

    const ownerResult = await readUser('id', app.createdByUserId)
    if (!ownerResult.status || !ownerResult.data) {
        return structuredReturn(
            false,
            ownerResult.code === 200 ? 404 : ownerResult.code || 404,
            ownerResult.message || 'App owner not found'
        )
    }

    return checkOperatorHierarchy(operator, ownerResult.data)
}

export const adminEditApp = async (
    operator: Pick<SessionData, 'userId' | 'globalRole'>,
    appId: string,
    patch: AdminEditAppPatch
) => {
    logger.debug('service/admin', 'Editing admin app', { operatorId: operator.userId, appId, patch })

    try {
        const existingAppResult = await findApp(appId)
        if (!existingAppResult.status || !existingAppResult.data) {
            return structuredReturn(false, existingAppResult.code || 404, existingAppResult.message || 'App not found')
        }

        const existingApp = existingAppResult.data
        const permissionCheck = await checkAppOperatorPermission(operator, existingApp, patch.isInternal !== undefined)
        if (!permissionCheck.status) return permissionCheck
        const updateParams: UpdateAppParams = {}
        const changes: RecordChange = {}

        if (patch.status !== undefined) {
            updateParams.status = patch.status
            changes.status = { former: existingApp.status, current: patch.status }
        }

        if (patch.isInternal !== undefined) {
            updateParams.isInternal = patch.isInternal
            changes.isInternal = { former: existingApp.isInternal, current: patch.isInternal }
        }

        const infoPatch: NonNullable<UpdateAppParams['info']> = {}
        if (patch.name !== undefined) {
            infoPatch.name = patch.name
            changes.name = { former: existingApp.name, current: patch.name }
        }
        if (patch.description !== undefined) {
            infoPatch.description = patch.description
            changes.description = { former: existingApp.description ?? null, current: patch.description }
        }
        if (patch.iconURL !== undefined) {
            infoPatch.iconURL = patch.iconURL
            changes.appIcon = { former: existingApp.appIcon ?? null, current: patch.iconURL }
        }
        if (patch.appURL !== undefined) {
            infoPatch.appURL = patch.appURL
            changes.appUrl = { former: existingApp.appUrl ?? null, current: patch.appURL }
        }
        if (Object.keys(infoPatch).length > 0) {
            updateParams.info = infoPatch
        }

        if (patch.callbackUrls !== undefined) {
            const normalized = normalizeCallbackUrls(patch.callbackUrls)
            if (!normalized.status) {
                return structuredReturn(false, 400, 'Invalid callback URL provided')
            }
            updateParams.callbackUrls = normalized.data
            changes.callbackUrls = {
                former: existingApp.callbackUrls.join(','),
                current: normalized.data.join(',')
            }
        }

        if (patch.scopes !== undefined) {
            const validScopes = AppIdentityScopeHelper.verify(patch.scopes)
            if (!validScopes) {
                return structuredReturn(false, 400, 'Invalid app scopes provided')
            }
            const normalizedScopes = AppIdentityScopeHelper.normalize(patch.scopes as AppScope[])
            updateParams.scopes = normalizedScopes
            changes.scopes = {
                former: existingApp.scopes.join(','),
                current: normalizedScopes.join(',')
            }
        }

        const editResult = await editApp(appId, updateParams, true)
        if (!editResult.status) {
            return structuredReturn(false, editResult.code || 500, editResult.message || 'Failed to update app')
        }

        AuditService.recordAudit({
            action: 'user.app.update.success',
            details: {
                appId,
                changes
            },
            userId: existingApp.createdByUserId ?? undefined
        })

        const updatedApp = await findApp(appId)
        return structuredReturn(true, 200, 'App updated successfully', updatedApp.data ?? null)
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error updating app')
    }
}

export const adminRemoveApp = async (
    operator: Pick<SessionData, 'userId' | 'globalRole'>,
    appId: string,
    reason?: string
) => {
    logger.debug('service/admin', 'Removing app by admin', { operatorId: operator.userId, appId, reason })
    try {
        const existingAppResult = await findApp(appId)
        if (!existingAppResult.status || !existingAppResult.data) {
            return structuredReturn(false, existingAppResult.code || 404, existingAppResult.message || 'App not found')
        }

        const permissionCheck = await checkAppOperatorPermission(operator, existingAppResult.data)
        if (!permissionCheck.status) return permissionCheck

        const auditReason = reason ?? 'Admin forced app deletion'
        const result = await removeApp(appId, auditReason)
        if (!result.status) {
            return structuredReturn(false, result.code || 500, result.message || 'Failed to delete app')
        }
        return structuredReturn(true, 200, 'App deleted successfully', { appId, reason: auditReason })
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error deleting app')
    }
}

export interface AdminAuditListParams extends ReadAuditLogListFilters {
    offset: number
    limit: number
}

export const adminFindAuditList = async (params: AdminAuditListParams) => {
    logger.debug('service/admin', 'Finding admin audit list', params)
    try {
        if (params.from && params.to && params.from > params.to) {
            return structuredReturn(false, 400, 'Invalid time range: from must be earlier than or equal to to')
        }
        const { offset, limit, ...filters } = params
        return await AuditService.listAudits(offset, limit, filters)
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error listing audits')
    }
}

export interface AdminSecurityAuditListParams extends ReadSecurityAuditLogListFilters {
    offset: number
    limit: number
}

export const adminFindSecurityAuditList = async (params: AdminSecurityAuditListParams) => {
    logger.debug('service/admin', 'Finding admin security audit list', params)
    try {
        if (params.from && params.to && params.from > params.to) {
            return structuredReturn(false, 400, 'Invalid time range: from must be earlier than or equal to to')
        }
        const { offset, limit, ...filters } = params
        return await AuditService.listSecurityAudits(offset, limit, filters)
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error listing security audits')
    }
}

export const adminFindSiteOptionList = async () => {
    logger.debug('service/admin', 'Finding admin site option list')
    try {
        return await findAllSiteOptions()
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error listing site options')
    }
}

export const adminEditSiteOption = async <K extends SiteOptions>(key: K, value: AuditValue) => {
    logger.debug('service/admin', 'Editing admin site option', { key, value })
    try {
        const validationError = validateSiteOptionValue(key, value)
        if (validationError) {
            return structuredReturn(false, 400, validationError)
        }

        return await editSiteOption(key, value as SiteOptionValue<K>)
    } catch (error) {
        return serviceErrorHandler(error, 'service/admin', 'Error updating site option')
    }
}
