import {
    authSessionElevationHandler,
    checkIfLoginHandler,
    loginHandler,
    logoutHandler,
    registrationHandler,
    userFindPasswdHandler
} from '@controller/auth.controller'
import { sessionHook } from '@plugin/hook/session.hook'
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

    // 该 Hook 会在 req 对象上挂载 req.session 属性
    router.addHook('preHandler', sessionHook)

    router.post('/register', { schema: { body: authRegistrationRequestSchema } }, registrationHandler)
    router.post('/login', { schema: { body: AuthLoginRequestSchema } }, loginHandler)

    router.post('/logout', { schema: { body: AuthLogoutRequestSchema } }, logoutHandler)
    router.get('/logout', logoutHandler)

    router.get('/check', checkIfLoginHandler)

    router.post('/find-password', { schema: { body: authFindPasswordRequestSchema } }, userFindPasswdHandler)
    router.post('/session/elevate', { schema: { body: authElevateSessionRequestSchema } }, authSessionElevationHandler)
}
