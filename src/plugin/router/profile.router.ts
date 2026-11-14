import {
    changePrimaryProfileHandler,
    fetchProfileHandler,
    fetchProfileListHandler
} from '@controller/profile.controller'
import { sessionHook } from '@plugin/hook/session.hook'
import { sessionPrimaryGuardHook } from '@plugin/hook/sessionPrimaryGuard.hook'
import { sessionRequiredHook } from '@plugin/hook/sessionRequired.hook'
import {
    profileChangePrimaryRequestSchema,
    profileIdParamsSchema
} from '@schema/profile.schema'
import { FastifyInstance, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /profile/*
export const profileRouter = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    // [用户界面路由] Profile 管理路由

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
}
