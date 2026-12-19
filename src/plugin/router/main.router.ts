import { adminRouter } from '@plugin/router/admin.router'
import { appRouter } from '@plugin/router/app.router'
import { authRouter } from '@plugin/router/auth.router'
import { bindRouter } from '@plugin/router/bind.router'
import { challengeRouter } from '@plugin/router/challenge.router'
import { oauthRouter } from '@plugin/router/oauth.router'
import { profileRouter } from '@plugin/router/profile.router'
import { siteRouter } from '@plugin/router/site.router'
import { userRouter } from '@plugin/router/user.router'
import { verifierRouter } from '@plugin/router/verifier.router'
import { viewRouter } from '@plugin/router/view.router'
import { structuredResponse } from '@util/common.util'
import { logger } from '@util/logger.util'
import { FastifyInstance, FastifyPluginOptions } from 'fastify'

// Router: /api/v1/*
export const mainRouter = (app: FastifyInstance, _options: FastifyPluginOptions) => {
    app.register(
        (v1) => {
            v1.register(verifierRouter, { prefix: '/verifier' })
            v1.register(authRouter, { prefix: '/auth' })
            v1.register(userRouter, { prefix: '/user' })
            v1.register(appRouter, { prefix: '/app' })
            v1.register(bindRouter, { prefix: '/bind' })
            v1.register(challengeRouter, { prefix: '/challenge' })
            v1.register(profileRouter, { prefix: '/profile' })
            v1.register(oauthRouter, { prefix: '/oauth' })
            v1.register(adminRouter, { prefix: '/admin' })
            v1.register(siteRouter, { prefix: '/site' })

            v1.register(
                async (router) => {
                    router.get('/', async (_req, reply) => {
                        const version = process.env.version || 'unknown'
                        const build = process.env.build || 'unknown'
                        return reply.status(200).send(
                            structuredResponse(true, 200, 'Version retrieved successfully', {
                                api: '1.1.261208',
                                version,
                                build
                            })
                        )
                    })
                },
                { prefix: '/version' }
            )
        },
        { prefix: '/api/v1' }
    )

    app.register(viewRouter)

    app.setErrorHandler(async (error: Error & { statusCode?: number; status?: number }, _request, reply) => {
        const rawCode = error.statusCode ?? error.status
        const normalizedCode = rawCode && rawCode >= 400 && rawCode < 500 ? 400 : rawCode && rawCode >= 500 ? 500 : 500
        const message = normalizedCode === 400 ? 'Bad Request' : 'Internal Server Error'

        logger.error('router/error', 'Unhandled error', {
            rawCode,
            normalizedCode,
            message: error.message
        })

        return reply.status(normalizedCode).send(structuredResponse(false, normalizedCode as 400 | 500, message))
    })

    app.setNotFoundHandler(async (_request, reply) => {
        reply.status(404).send(structuredResponse(false, 404, 'Not Found'))
    })
}
