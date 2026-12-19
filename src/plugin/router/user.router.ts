import {
    fetchCurrentProfileHandler,
    listUserActivitiesHandler,
    listUserAuthorizedAppsHandler,
    revokeUserAuthorizedAppHandler,
    updateUserHandler
} from '@controller/user.controller'
import { sessionHook } from '@plugin/hook/session.hook'
import { sessionPrimaryGuardHook } from '@plugin/hook/sessionPrimaryGuard.hook'
import { sessionRequiredHook } from '@plugin/hook/sessionRequired.hook'
import {
    userActivitiesQuerySchema,
    userRevokeAuthorizedAppRequestSchema,
    userSettingsRequestSchema
} from '@schema/user.schema'
import { FastifyInstance, FastifyPluginAsync, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /user/*
export const userRouter: FastifyPluginAsync = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    // [用户界面路由] 用户信息和设置相关路由

    // 该 Hook 会在 req 对象上挂载 req.session 属性
    router.addHook('preHandler', sessionHook)
    router.addHook('preHandler', sessionRequiredHook)

    router.get('/me', fetchCurrentProfileHandler)

    // 特殊路由 强制要求携带 PrimarySession
    // （嵌套 register + addHook 挂载，避免路由级 preHandler 破坏 ZodTypeProvider 的类型推导）
    router.register(async (router) => {
        router.addHook('preHandler', sessionPrimaryGuardHook)
        router.patch('/settings', { schema: { body: userSettingsRequestSchema } }, updateUserHandler)

        router.get('/me/authorization', listUserAuthorizedAppsHandler)
        router.post(
            '/me/authorization/revoke',
            { schema: { body: userRevokeAuthorizedAppRequestSchema } },
            revokeUserAuthorizedAppHandler
        )
        router.get('/me/activities', { schema: { querystring: userActivitiesQuerySchema } }, listUserActivitiesHandler)
    })
}
