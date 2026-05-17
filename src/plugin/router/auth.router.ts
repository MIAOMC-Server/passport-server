import {
    checkIfLoginHandler,
    loginHandler,
    logoutHandler,
    registrationHandler,
    userFindPasswdHandler
} from '@controller/auth.controller'
import { sessionHook } from '@plugin/hook/session.hook'
import {
    findPasswordRequestSchema,
    userLoginRequestSchema,
    userLogoutRequestSchema,
    userRegistrationRequestSchema
} from '@schema/auth.schema'
import { FastifyInstance, FastifyPluginAsync, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /auth/*
export const authRouter: FastifyPluginAsync = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    // 该 Hook 会在 req 对象上挂载 req.session 属性
    router.addHook('preHandler', sessionHook)

    router.post('/register', { schema: { body: userRegistrationRequestSchema } }, registrationHandler)
    router.post('/login', { schema: { body: userLoginRequestSchema } }, loginHandler)

    router.post('/logout', { schema: { body: userLogoutRequestSchema } }, logoutHandler)
    router.get('/logout', logoutHandler)

    router.get('/check', checkIfLoginHandler)

    router.post('/find-password', { schema: { body: findPasswordRequestSchema } }, userFindPasswdHandler)
}
