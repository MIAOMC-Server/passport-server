import {
    changePrimaryProfileHandler,
    fetchProfileHandler,
    fetchProfileListHandler,
    profileAuthorizeAppHandler,
    selectProfileFetchListHandler,
    selectProfileHandler
} from '@controller/profile.controller'
import { sessionHook } from '@plugin/hook/session.hook'
import { sessionPrimaryGuardHook } from '@plugin/hook/sessionPrimaryGuard.hook'
import { sessionRequiredHook } from '@plugin/hook/sessionRequired.hook'
import {
    profileAuthorizeAppRequestSchema,
    profileChangePrimaryRequestSchema,
    profileIdParamsSchema,
    profileSelectFetchListRequestSchema,
    profileSelectRequestSchema
} from '@schema/profile.schema'
import { FastifyInstance, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /profile/*
export const profileRouter = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    // [用户界面路由] Profile 管理和选择路由

    router.addHook('preHandler', sessionHook)
    router.addHook('preHandler', sessionRequiredHook)

    router.get('/list', fetchProfileListHandler)
    router.get('/id/:profile_id', { schema: { params: profileIdParamsSchema } }, fetchProfileHandler)

    // 特殊路由 强制要求携带 PrimarySession
    // （嵌套 register + addHook 挂载，避免路由级 preHandler 破坏 ZodTypeProvider 的类型推导）
    router.register(async (router) => {
        router.addHook('preHandler', sessionPrimaryGuardHook)
        router.patch(
            '/set-primary',
            { schema: { body: profileChangePrimaryRequestSchema } },
            changePrimaryProfileHandler
        )
    })

    // Profile 选择接口，需要提供 Ticket
    router.post('/select', { schema: { body: profileSelectRequestSchema } }, selectProfileHandler)
    router.get(
        '/select/fetch-list',
        { schema: { querystring: profileSelectFetchListRequestSchema } },
        selectProfileFetchListHandler
    )
    // Profile 授权 App 接口
    router.post('/authorize', { schema: { body: profileAuthorizeAppRequestSchema } }, profileAuthorizeAppHandler)
}
