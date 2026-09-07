import {
    appDeleteHandler,
    appEditHandler,
    appIntrospectRedeemHandler,
    appPairwiseResolveMaskHandler,
    appRotateSecretHandler,
    appTransferHandler,
    createAppHandler,
    InitializeAppTicketHandler,
    listAppHandler,
    readAppHandler,
    readAppTicketHandler,
    RedeemAppTicketHandler
} from '@controller/app.controller'
import { introspectRotateHandler } from '@controller/introspect.controller'
import { appHook } from '@plugin/hook/app.hook'
import { introspectHook } from '@plugin/hook/introspect.hook'
import { sessionHook } from '@plugin/hook/session.hook'
import { sessionPrimaryGuardHook } from '@plugin/hook/sessionPrimaryGuard.hook'
import { sessionRequiredHook } from '@plugin/hook/sessionRequired.hook'
import {
    appCreateRequestSchema,
    appDeleteRequestSchema,
    appEditRequestSchema,
    appInitializeTicketRequestSchema,
    appPairwiseResolveMaskRequestSchema,
    appReadTicketQuerySchema,
    appRedeemTicketRequestSchema,
    appTransferRequestSchema
} from '@schema/app.schema'
import { FastifyInstance, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /app/*
export const appRouter = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    // [用户界面路由] App 管理相关路由（走正常 challenge 流程）
    router.register(async (router) => {
        // [用户界面路由] 不需要 PrimarySession 的路由
        router.addHook('preHandler', sessionHook)
        router.addHook('preHandler', sessionRequiredHook)
        router.get('/read-ticket', { schema: { querystring: appReadTicketQuerySchema } }, readAppTicketHandler)
    })

    router.register(async (router) => {
        // [用户界面路由] 需要 PrimarySession 的路由
        router.addHook('preHandler', sessionHook)
        router.addHook('preHandler', sessionRequiredHook)
        router.addHook('preHandler', sessionPrimaryGuardHook)

        // 创建 App
        router.post('/create', { schema: { body: appCreateRequestSchema } }, createAppHandler)

        // 列出我的 App
        router.get('/list', listAppHandler)

        // App 相关操作（读取、删除、编辑、转让、轮换 secret）
        router.get('/:appId', readAppHandler)
        router.post('/:appId/delete', { schema: { body: appDeleteRequestSchema } }, appDeleteHandler)
        router.patch('/:appId/edit', { schema: { body: appEditRequestSchema } }, appEditHandler)
        router.post('/:appId/transfer', { schema: { body: appTransferRequestSchema } }, appTransferHandler)
        router.post('/:appId/rotate-secret', appRotateSecretHandler)
    })

    // [API路由] app ticket HMAC 路由（服务端对服务端，不走 challenge）
    router.register(async (router) => {
        router.addHook('onRequest', async (req) => {
            req.challenge = { enabled: false }
        })

        router.addHook('preHandler', appHook)

        // 生成临时 Ticket
        router.post(
            '/ticket/generate',
            { schema: { body: appInitializeTicketRequestSchema } },
            InitializeAppTicketHandler
        )

        // 兑换 Ticket 为 IntrospectToken
        router.post('/ticket/redeem', { schema: { body: appRedeemTicketRequestSchema } }, RedeemAppTicketHandler)

        // 根据 pairwise mask 解析 email
        router.get(
            '/pairwise/resolve-email',
            { schema: { querystring: appPairwiseResolveMaskRequestSchema } },
            appPairwiseResolveMaskHandler
        )
    })

    // [API路由] introspect HMAC 路由（服务端对服务端，不走 challenge）
    router.register(async (router) => {
        router.addHook('onRequest', async (req) => {
            req.challenge = { enabled: false }
        })

        router.addHook('preHandler', appHook)
        router.addHook('preHandler', introspectHook)

        // 根据 introspect token 兑换用户信息
        router.get('/introspect/redeem', appIntrospectRedeemHandler)

        // 轮换 introspect token
        router.get('/introspect/rotate', introspectRotateHandler)
    })
}
