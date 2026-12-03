import {
    adminDeleteAppHandler,
    adminGetAppDetailHandler,
    adminGetUserDetailHandler,
    adminListAppsHandler,
    adminListAuditsHandler,
    adminListProfilesHandler,
    adminListSecurityAuditsHandler,
    adminListSiteOptionsHandler,
    adminListUsersHandler,
    adminOverviewHandler,
    adminRevokeUserSessionsHandler,
    adminUpdateAppHandler,
    adminUpdateProfileStatusHandler,
    adminUpdateSiteOptionHandler,
    adminUpdateUserRoleHandler,
    adminUpdateUserStatusHandler
} from '@controller/admin.controller'
import { adminGuardHook } from '@plugin/hook/adminGuard.hook'
import { sessionHook } from '@plugin/hook/session.hook'
import { sessionPrimaryGuardHook } from '@plugin/hook/sessionPrimaryGuard.hook'
import { sessionRequiredHook } from '@plugin/hook/sessionRequired.hook'
import {
    adminAppIdParamSchema,
    adminAppsQuerySchema,
    adminAuditsQuerySchema,
    adminDeleteAppBodySchema,
    adminOverviewQuerySchema,
    adminProfileIdParamSchema,
    adminProfilesQuerySchema,
    adminSecurityAuditsQuerySchema,
    adminSiteOptionParamSchema,
    adminUpdateAppBodySchema,
    adminUpdateProfileStatusBodySchema,
    adminUpdateSiteOptionBodySchema,
    adminUpdateUserRoleBodySchema,
    adminUpdateUserStatusBodySchema,
    adminUserIdParamSchema,
    adminUsersQuerySchema
} from '@schema/admin.schema'
import { FastifyInstance, FastifyPluginAsync, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /admin/*
export const adminRouter: FastifyPluginAsync = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    // 管理员路由统一守卫链：解析 Session -> 必须登录 -> 必须为主 Session -> 校验管理员角色并注入操作上下文
    router.addHook('preHandler', sessionHook)
    router.addHook('preHandler', sessionRequiredHook)
    router.addHook('preHandler', sessionPrimaryGuardHook)
    router.addHook('preHandler', adminGuardHook)

    // 1. 概览统计
    router.get('/overview', { schema: { querystring: adminOverviewQuerySchema } }, adminOverviewHandler)

    // 2. 用户管理
    router.get('/users', { schema: { querystring: adminUsersQuerySchema } }, adminListUsersHandler)
    router.get('/users/:userId', { schema: { params: adminUserIdParamSchema } }, adminGetUserDetailHandler)
    router.patch(
        '/users/:userId/status',
        { schema: { params: adminUserIdParamSchema, body: adminUpdateUserStatusBodySchema } },
        adminUpdateUserStatusHandler
    )
    router.patch(
        '/users/:userId/role',
        { schema: { params: adminUserIdParamSchema, body: adminUpdateUserRoleBodySchema } },
        adminUpdateUserRoleHandler
    )
    router.post(
        '/users/:userId/revoke-sessions',
        { schema: { params: adminUserIdParamSchema } },
        adminRevokeUserSessionsHandler
    )

    // 3. Profile 管理
    router.get('/profiles', { schema: { querystring: adminProfilesQuerySchema } }, adminListProfilesHandler)
    router.patch(
        '/profiles/:profileId/status',
        { schema: { params: adminProfileIdParamSchema, body: adminUpdateProfileStatusBodySchema } },
        adminUpdateProfileStatusHandler
    )

    // 4. App 管理
    router.get('/apps', { schema: { querystring: adminAppsQuerySchema } }, adminListAppsHandler)
    router.get('/apps/:appId', { schema: { params: adminAppIdParamSchema } }, adminGetAppDetailHandler)
    router.patch(
        '/apps/:appId',
        { schema: { params: adminAppIdParamSchema, body: adminUpdateAppBodySchema } },
        adminUpdateAppHandler
    )
    router.post(
        '/apps/:appId/delete',
        { schema: { params: adminAppIdParamSchema, body: adminDeleteAppBodySchema } },
        adminDeleteAppHandler
    )

    // 5. 审计日志
    router.get('/audits', { schema: { querystring: adminAuditsQuerySchema } }, adminListAuditsHandler)
    router.get(
        '/security-audits',
        { schema: { querystring: adminSecurityAuditsQuerySchema } },
        adminListSecurityAuditsHandler
    )

    // 6. 站点配置
    router.get('/site-options', adminListSiteOptionsHandler)
    router.put(
        '/site-options/:key',
        { schema: { params: adminSiteOptionParamSchema, body: adminUpdateSiteOptionBodySchema } },
        adminUpdateSiteOptionHandler
    )
}
