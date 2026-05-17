import {
    appIntrospectRedeemHandler,
    createAppHandler,
    InitializeAppTicketHandler,
    listAppHandler,
    RedeemAppTicketHandler
} from '@controller/app.controller'
import { introspectRotateHandler } from '@controller/introspect.controller'
import { appHook } from '@plugin/hook/app.hook'
import { introspectHook } from '@plugin/hook/introspect.hook'
import { sessionHook } from '@plugin/hook/session.hook'
import {
    appInitializeTicketRequestSchema,
    appRedeemTicketRequestSchema,
    createAppRequestSchema
} from '@schema/app.schema'
import { FastifyInstance, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /app/*
export const appRouter = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    // 使用 register 防止 sessionHook 对其他路由造成影响
    router.register(async (router) => {
        router.addHook('preHandler', sessionHook)
        router.post('/create', { schema: { body: createAppRequestSchema } }, createAppHandler)

        router.get('/list', listAppHandler)
        // TODO: 更新 App 接口后面再加上去
    })

    router.addHook('preHandler', appHook)
    router.post('/ticket/generate', { schema: { body: appInitializeTicketRequestSchema } }, InitializeAppTicketHandler)
    router.post('/ticket/redeem', { schema: { body: appRedeemTicketRequestSchema } }, RedeemAppTicketHandler)

    // Introspect 相关操作
    router.addHook('preHandler', introspectHook)

    router.get('/introspect/redeem', appIntrospectRedeemHandler)
    router.get('/introspect/rotate', introspectRotateHandler)
}
