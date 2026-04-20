import {
    checkCurrentSessionHandler,
    fetchCurrentUserHandler,
    loginRequestHandler,
    logoutRequestHandler,
    registrationRequestsHandler,
    userSettingsHandler
} from '@controller/auth.controller'
import { sessionHook } from '@plugin/hook/session.hook'
import { userLoginSchema, userLogoutSchema, userRegistrationSchema, userSettingsSchema } from '@schema/auth.schema'
import { FastifyInstance, FastifyPluginAsync, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /auth/*
export const authRouter: FastifyPluginAsync = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    // 该 Hook 会在 req 对象上挂载 req.session 属性
    router.addHook('preHandler', sessionHook)

    router.post('/register', { schema: { body: userRegistrationSchema } }, registrationRequestsHandler)
    router.post('/login', { schema: { body: userLoginSchema } }, loginRequestHandler)

    router.post('/logout', { schema: { body: userLogoutSchema } }, logoutRequestHandler)
    router.get('/logout', logoutRequestHandler)

    router.get('/me', fetchCurrentUserHandler)
    router.get('/check', checkCurrentSessionHandler)

    router.patch('/settings', { schema: { body: userSettingsSchema } }, userSettingsHandler)
}
