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

    // session 相关路由（走正常 challenge 流程）
    router.register(async (router) => {
        router.addHook('preHandler', sessionHook)
        router.get('/read-ticket', { schema: { querystring: appReadTicketQuerySchema } }, readAppTicketHandler)
        router.post('/create', { schema: { body: appCreateRequestSchema } }, createAppHandler)
        router.get('/list', listAppHandler)

        router.get('/:appId', readAppHandler)
        router.post('/:appId/delete', { schema: { body: appDeleteRequestSchema } }, appDeleteHandler)
        router.patch('/:appId/edit', { schema: { body: appEditRequestSchema } }, appEditHandler)
        router.post('/:appId/transfer', { schema: { body: appTransferRequestSchema } }, appTransferHandler)
        router.post('/:appId/rotate-secret', appRotateSecretHandler)
    })

    // app ticket HMAC 路由（服务端对服务端，不走 challenge）
    router.register(async (router) => {
        router.addHook('onRequest', async (req) => {
            req.challenge = { enabled: false }
        })
        router.addHook('preHandler', appHook)
        router.post(
            '/ticket/generate',
            { schema: { body: appInitializeTicketRequestSchema } },
            InitializeAppTicketHandler
        )
        router.post('/ticket/redeem', { schema: { body: appRedeemTicketRequestSchema } }, RedeemAppTicketHandler)
        router.get(
            '/pairwise/resolve-email',
            { schema: { querystring: appPairwiseResolveMaskRequestSchema } },
            appPairwiseResolveMaskHandler
        )
    })

    // introspect HMAC 路由（服务端对服务端，不走 challenge）
    router.register(async (router) => {
        router.addHook('onRequest', async (req) => {
            req.challenge = { enabled: false }
        })
        router.addHook('preHandler', appHook)
        router.addHook('preHandler', introspectHook)
        router.get('/introspect/redeem', appIntrospectRedeemHandler)
        router.get('/introspect/rotate', introspectRotateHandler)
    })
}
