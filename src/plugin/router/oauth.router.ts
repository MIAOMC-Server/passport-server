import { introspectRotateHandler } from '@controller/introspect.controller'
import {
    authorizeOAuthSubjectHandler,
    consentOAuthSubjectHandler,
    fetchOAuthSubjectsHandler,
    initOAuthTicketHandler,
    redeemOAuthIntrospectHandler,
    redeemOAuthTicketHandler,
    requireOAuthIntrospectHandler
} from '@controller/oauth.controller'
import { appHook } from '@plugin/hook/app.hook'
import { introspectHook } from '@plugin/hook/introspect.hook'
import { sessionHook } from '@plugin/hook/session.hook'
import { sessionRequiredHook } from '@plugin/hook/sessionRequired.hook'
import {
    oauthAuthorizeRequestSchema,
    oauthConsentRequestSchema,
    oauthIntrospectRequireRequestSchema,
    oauthSubjectsQuerySchema,
    oauthTicketInitializeRequestSchema,
    oauthTicketRedeemRequestSchema
} from '@schema/oauth.schema'
import { FastifyInstance, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /api/v1/oauth/*
export const oauthRouter = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    // [用户界面路由] 网页端 OAuth 授权流（需登录 Session）
    router.register(async (router) => {
        router.addHook('preHandler', sessionHook)
        router.addHook('preHandler', sessionRequiredHook)

        // 1. 根据 ticket 获取 App 信息及当前用户可选主体列表
        router.get('/subjects', { schema: { querystring: oauthSubjectsQuerySchema } }, fetchOAuthSubjectsHandler)

        // 2. 授权选定主体
        router.post('/consent', { schema: { body: oauthConsentRequestSchema } }, consentOAuthSubjectHandler)

        // 3. 最终确认授权主体，消费 Ticket 签发 Token 并获取重定向跳转
        router.post('/authorize', { schema: { body: oauthAuthorizeRequestSchema } }, authorizeOAuthSubjectHandler)
    })

    // [API路由] OAuth Ticket HMAC 路由（服务端对服务端，不走 challenge）
    router.register(async (router) => {
        router.addHook('onRequest', async (req) => {
            req.challenge = { enabled: false }
        })
        router.addHook('preHandler', appHook)

        // 1. 生成临时 OAuth Ticket
        router.post(
            '/ticket/generate',
            { schema: { body: oauthTicketInitializeRequestSchema } },
            initOAuthTicketHandler
        )

        // 2. 兑换 Ticket 为 Introspect Token
        router.post('/ticket/redeem', { schema: { body: oauthTicketRedeemRequestSchema } }, redeemOAuthTicketHandler)
    })

    // [API路由] Introspect HMAC 路由（服务端对服务端，不走 challenge）
    router.register(async (router) => {
        router.addHook('onRequest', async (req) => {
            req.challenge = { enabled: false }
        })
        router.addHook('preHandler', appHook)
        router.addHook('preHandler', introspectHook)

        // 1. 根据 introspect token 兑换用户信息及裁剪后的 requiredData
        router.get('/introspect/redeem', redeemOAuthIntrospectHandler)

        // 2. 按需提取敏感扩展声明（email、real_id 等）
        router.post(
            '/introspect/require',
            { schema: { body: oauthIntrospectRequireRequestSchema } },
            requireOAuthIntrospectHandler
        )

        // 3. 轮换 introspect token
        router.get('/introspect/rotate', introspectRotateHandler)
    })
}
