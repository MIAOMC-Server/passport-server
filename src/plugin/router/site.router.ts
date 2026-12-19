import { getPublicSiteConfigsHandler } from '@controller/site.controller'
import { FastifyInstance, FastifyPluginAsync, FastifyPluginOptions } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

// Router: /site/*
export const siteRouter: FastifyPluginAsync = async (fastify: FastifyInstance, _options: FastifyPluginOptions) => {
    const router = fastify.withTypeProvider<ZodTypeProvider>()

    // 公开站点配置豁免全局人机质询，确保触发 999 时前端仍可正常读取站点标题与 Logo
    router.addHook('onRequest', async (req) => {
        req.challenge = { enabled: false }
    })

    router.get('/configs', getPublicSiteConfigsHandler)
}
