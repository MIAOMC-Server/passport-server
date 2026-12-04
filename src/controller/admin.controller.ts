import {
    AdminAppIdParam,
    AdminAppsQuery,
    AdminAuditsQuery,
    AdminDeleteAppBody,
    AdminOverviewQuery,
    AdminProfileIdParam,
    AdminProfilesQuery,
    AdminSecurityAuditsQuery,
    AdminSiteOptionParam,
    AdminUpdateAppBody,
    AdminUpdateProfileStatusBody,
    AdminUpdateSiteOptionBody,
    AdminUpdateUserRoleBody,
    AdminUpdateUserStatusBody,
    AdminUserIdParam,
    AdminUsersQuery
} from '@schema/admin.schema'
import {
    adminEditApp,
    adminEditProfileStatus,
    adminEditSiteOption,
    adminEditUserRole,
    adminEditUserStatus,
    adminFindAppDetail,
    adminFindAppList,
    adminFindAuditList,
    adminFindOverview,
    adminFindProfileList,
    adminFindSecurityAuditList,
    adminFindSiteOptionList,
    adminFindUserDetail,
    adminFindUserList,
    adminRemoveApp,
    adminRevokeUserSessions
} from '@service/admin.service'
import { structuredResponse } from '@util/common.util'
import { controllerErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

export const adminOverviewHandler = async (
    req: FastifyRequest<{ Querystring: AdminOverviewQuery }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin overview handler triggered', { url: req.url, method: req.method })
    try {
        const result = await adminFindOverview(req.query?.refresh ?? false)
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error fetching admin overview', reply)
    }
}

export const adminListUsersHandler = async (
    req: FastifyRequest<{ Querystring: AdminUsersQuery }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin list users handler triggered', { url: req.url, method: req.method })
    try {
        const { offset, limit, search, status, global_role, include_deleted } = req.query
        const result = await adminFindUserList({
            offset,
            limit,
            search,
            status,
            globalRole: global_role,
            includeDeleted: include_deleted
        })
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error listing users', reply)
    }
}

export const adminGetUserDetailHandler = async (
    req: FastifyRequest<{ Params: AdminUserIdParam }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin get user detail handler triggered', { url: req.url, method: req.method })
    try {
        const result = await adminFindUserDetail(req.params.userId)
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error getting user detail', reply)
    }
}

export const adminUpdateUserStatusHandler = async (
    req: FastifyRequest<{ Params: AdminUserIdParam; Body: AdminUpdateUserStatusBody }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin update user status handler triggered', {
        url: req.url,
        method: req.method
    })
    const operator = req.session!.data
    try {
        const result = await adminEditUserStatus(operator, req.params.userId, req.body.status, req.body.status_reason)
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error updating user status', reply)
    }
}

export const adminUpdateUserRoleHandler = async (
    req: FastifyRequest<{ Params: AdminUserIdParam; Body: AdminUpdateUserRoleBody }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin update user role handler triggered', { url: req.url, method: req.method })
    const operator = req.session!.data
    try {
        const result = await adminEditUserRole(operator, req.params.userId, req.body.global_role)
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error updating user role', reply)
    }
}

export const adminRevokeUserSessionsHandler = async (
    req: FastifyRequest<{ Params: AdminUserIdParam }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin revoke user sessions handler triggered', {
        url: req.url,
        method: req.method
    })
    const operator = req.session!.data
    try {
        const result = await adminRevokeUserSessions(operator, req.params.userId)
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error revoking user sessions', reply)
    }
}

export const adminListProfilesHandler = async (
    req: FastifyRequest<{ Querystring: AdminProfilesQuery }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin list profiles handler triggered', { url: req.url, method: req.method })
    try {
        const { offset, limit, user_id, status, search, include_deleted } = req.query
        const result = await adminFindProfileList({
            offset,
            limit,
            userId: user_id,
            status,
            search,
            includeDeleted: include_deleted
        })
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error listing profiles', reply)
    }
}

export const adminUpdateProfileStatusHandler = async (
    req: FastifyRequest<{ Params: AdminProfileIdParam; Body: AdminUpdateProfileStatusBody }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin update profile status handler triggered', {
        url: req.url,
        method: req.method
    })
    const operator = req.session!.data
    try {
        const result = await adminEditProfileStatus(
            operator,
            req.params.profileId,
            req.body.status,
            req.body.status_reason
        )
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error updating profile status', reply)
    }
}

export const adminListAppsHandler = async (
    req: FastifyRequest<{ Querystring: AdminAppsQuery }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin list apps handler triggered', { url: req.url, method: req.method })
    try {
        const { offset, limit, search, status, is_internal, owner_id, include_deleted } = req.query
        const result = await adminFindAppList({
            offset,
            limit,
            search,
            status,
            isInternal: is_internal,
            createdByUserId: owner_id,
            includeDeleted: include_deleted
        })
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error listing apps', reply)
    }
}

export const adminGetAppDetailHandler = async (
    req: FastifyRequest<{ Params: AdminAppIdParam }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin get app detail handler triggered', { url: req.url, method: req.method })
    try {
        const result = await adminFindAppDetail(req.params.appId)
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error getting app detail', reply)
    }
}

export const adminUpdateAppHandler = async (
    req: FastifyRequest<{ Params: AdminAppIdParam; Body: AdminUpdateAppBody }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin update app handler triggered', { url: req.url, method: req.method })
    const operator = req.session!.data
    try {
        const result = await adminEditApp(operator, req.params.appId, {
            status: req.body.status,
            isInternal: req.body.is_internal,
            name: req.body.name,
            description: req.body.description,
            iconURL: req.body.icon_url,
            appURL: req.body.app_url,
            callbackUrls: req.body.callback_urls,
            scopes: req.body.scopes
        })
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error updating app', reply)
    }
}

export const adminDeleteAppHandler = async (
    req: FastifyRequest<{ Params: AdminAppIdParam; Body: AdminDeleteAppBody }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin delete app handler triggered', { url: req.url, method: req.method })
    const operator = req.session!.data
    try {
        const result = await adminRemoveApp(operator, req.params.appId, req.body?.reason)
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error deleting app', reply)
    }
}

export const adminListAuditsHandler = async (
    req: FastifyRequest<{ Querystring: AdminAuditsQuery }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin list audits handler triggered', { url: req.url, method: req.method })
    try {
        const { offset, limit, user_id, operator_id, profile_id, action, request_id, from, to } = req.query
        const result = await adminFindAuditList({
            offset,
            limit,
            userId: user_id,
            operatorId: operator_id,
            profileId: profile_id,
            action,
            requestId: request_id,
            from: from ? new Date(from) : undefined,
            to: to ? new Date(to) : undefined
        })
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error listing audits', reply)
    }
}

export const adminListSecurityAuditsHandler = async (
    req: FastifyRequest<{ Querystring: AdminSecurityAuditsQuery }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin list security audits handler triggered', {
        url: req.url,
        method: req.method
    })
    try {
        const { offset, limit, action, ip_address, request_id, from, to } = req.query
        const result = await adminFindSecurityAuditList({
            offset,
            limit,
            action,
            ipAddress: ip_address,
            requestId: request_id,
            from: from ? new Date(from) : undefined,
            to: to ? new Date(to) : undefined
        })
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error listing security audits', reply)
    }
}

export const adminListSiteOptionsHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('controller/admin', 'Admin list site options handler triggered', { url: req.url, method: req.method })
    try {
        const result = await adminFindSiteOptionList()
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error listing site options', reply)
    }
}

export const adminUpdateSiteOptionHandler = async (
    req: FastifyRequest<{ Params: AdminSiteOptionParam; Body: AdminUpdateSiteOptionBody }>,
    reply: FastifyReply
) => {
    logger.debug('controller/admin', 'Admin update site option handler triggered', {
        url: req.url,
        method: req.method
    })
    try {
        const result = await adminEditSiteOption(req.params.key, req.body.value)
        return reply
            .status(result.code)
            .send(structuredResponse(result.status, result.code, result.message, result.data))
    } catch (error) {
        return controllerErrorHandler(error, 'controller/admin', 'Error updating site option', reply)
    }
}
