import fastifyCookie from '@fastify/cookie'
import cors from '@fastify/cors'
import { challengeHook } from '@plugin/hook/challenge.hook'
import { globalHook } from '@plugin/hook/global.hook'
import { mainRouter } from '@plugin/router/main.router'
import { corsResolver } from '@util/corsResolver.util'
import { appConfig, verifyCriticalConfigs } from '@util/getConfig.util'
import Fastify from 'fastify'
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod'

export const bootstrapPassport = async () => {
    verifyCriticalConfigs()

    const app = Fastify({
        logger: appConfig('DEBUG', 'boolean', false) as boolean,
        trustProxy: 'loopback'
    })

    const secret = appConfig('SECRET', 'string') as string
    const resolvedOrigins = corsResolver() as (string | RegExp)[]

    app.setValidatorCompiler(validatorCompiler)
    app.setSerializerCompiler(serializerCompiler)
    app.register(fastifyCookie, { secret: secret, hook: 'onRequest' })

    app.addHook('onRequest', globalHook)
    app.addHook('preHandler', challengeHook)

    app.register(cors, {
        origin: resolvedOrigins,
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
        allowedHeaders: '*'
    })
    app.register(mainRouter)

    app.listen({ port: appConfig('PORT', 'number', 3000) as number, host: '0.0.0.0' })
}
