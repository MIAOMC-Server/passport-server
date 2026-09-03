import {
    authSessionElevationHandler,
    checkIfLoginHandler,
    loginHandler,
    logoutHandler,
    registrationHandler,
    userFindPasswdHandler
} from '@controller/auth.controller'
import { sessionHook } from '@plugin/hook/session.hook'
import { sessionRequiredHook } from '@plugin/hook/sessionRequired.hook'
import {
    authElevateSessionRequestSchema,
    authFindPasswordRequestSchema,
    AuthLoginRequestSchema,
    AuthLogoutRequestSchema,
    authRegistrationRequestSchema
} from '@schema/auth.schema'
import { FastifyInstance, FastifyPluginAsync, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /auth/*
export const authRouter: FastifyPluginAsync = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    // 这些路由不需要 sessionRequiredHook，允许未登录用户访问
    router.register(async (router) => {
        router.addHook('preHandler', sessionHook)

        router.post('/register', { schema: { body: authRegistrationRequestSchema } }, registrationHandler)
        router.post('/login', { schema: { body: AuthLoginRequestSchema } }, loginHandler)

        router.post('/logout', { schema: { body: AuthLogoutRequestSchema } }, logoutHandler)
        router.get('/logout', logoutHandler)

        // 检查用户是否已登录
        router.get('/check', checkIfLoginHandler)

        router.post('/find-password', { schema: { body: authFindPasswordRequestSchema } }, userFindPasswdHandler)
    })

    // 这些路由需要 sessionRequiredHook，要求用户已登录
    router.register(async (router) => {
        router.addHook('preHandler', sessionHook)
        router.addHook('preHandler', sessionRequiredHook)

        // session 提升
        router.post(
            '/session/elevate',
            { schema: { body: authElevateSessionRequestSchema } },
            authSessionElevationHandler
        )
    })
}
