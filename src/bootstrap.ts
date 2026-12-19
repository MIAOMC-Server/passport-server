import fastifyCookie from '@fastify/cookie'
import cors from '@fastify/cors'
import fastifyRateLimit from '@fastify/rate-limit'
import { challengeHook } from '@plugin/hook/challenge.hook'
import { globalHook } from '@plugin/hook/global.hook'
import { mainRouter } from '@plugin/router/main.router'
import { validateArgon2Runtime } from '@util/argon2.util'
import { structuredResponse } from '@util/common.util'
import { corsResolver } from '@util/corsResolver.util'
import { appConfig, verifyCriticalConfigs } from '@util/getConfig.util'
import { ipSubject } from '@util/ip.util'
import Fastify from 'fastify'
import fastifyRawBody from 'fastify-raw-body'
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod'

export interface BuildAppOptions {
    enableRateLimit?: boolean
    skipConfigValidation?: boolean
}

export const buildApp = async (options: BuildAppOptions = {}) => {
    const { enableRateLimit = true, skipConfigValidation = false } = options

    if (!skipConfigValidation) {
        verifyCriticalConfigs()
        validateArgon2Runtime()
    }

    const app = Fastify({
        logger: appConfig('DEBUG', 'boolean', false) as boolean,
        trustProxy: 'loopback'
    })

    const secret = appConfig('SECRET', 'string') as string
    const resolvedOrigins = corsResolver() as (string | RegExp)[]

    app.setValidatorCompiler(validatorCompiler)
    app.setSerializerCompiler(serializerCompiler)

    app.register(cors, {
        origin: resolvedOrigins,
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: '*'
    })

    app.register(fastifyCookie, { secret: secret, hook: 'onRequest' })
    app.register(fastifyRawBody, { field: 'rawBody', encoding: 'utf-8' })

    if (enableRateLimit) {
        app.register(fastifyRateLimit, {
            global: true,
            max: 256,
            timeWindow: '1 minute',

            keyGenerator: (req) => {
                const subject = ipSubject(req.ip)
                return subject.status && subject.subject ? subject.subject : req.ip
            },

            errorResponseBuilder: (_req, _context) => {
                return structuredResponse(false, 429, 'Too many requests, please try again later')
            }
        })
    }

    app.addHook('onRequest', globalHook)
    app.addHook('preHandler', challengeHook)

    app.register(mainRouter)

    await app.ready()
    return app
}

export const bootstrapPassport = async () => {
    const app = await buildApp()
    await app.listen({ port: appConfig('PORT', 'number', 3000) as number, host: '0.0.0.0' })
    return app
}
