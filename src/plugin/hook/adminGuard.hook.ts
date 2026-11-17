import { UserGlobalRole } from '@generated/prisma/enums'
import { ContextService } from '@service/context.service'
import { structuredResponse } from '@util/common.util'
import { logger } from '@util/logger.util'
import { FastifyReply, FastifyRequest } from 'fastify'

const allowedRoles = [UserGlobalRole.staff, UserGlobalRole.owner] as UserGlobalRole[]

/**
 * 管理员权限守卫钩子
 *
 * - **职责**: 拦截访问 `/api/v1/admin` 的请求，检查当前 Session 是否具有管理员权限
 * - **依赖/前置**: **必须依赖 `sessionHook` 先行** 解析出 `req.session`
 * - **输入来源**: Session 中的 `globalRole` 字段
 * - **挂载属性**: `ContextService` 中的 `isAdminOperation` 和 `operatorId`
 * - **拦截响应**: 非管理员请求返回 `404 Not Found`
 */
export const adminGuardHook = async (req: FastifyRequest, reply: FastifyReply) => {
    logger.debug('hook/adminGuard', 'Checking admin guard', { method: req.method, url: req.url })

    // 如果不是访问 /api/v1/admin 的请求，则不进行权限检查
    if (!req.url.startsWith('/api/v1/admin')) return

    const replyNotfound = (reply: FastifyReply) => {
        return reply.status(404).send(structuredResponse(false, 404, 'Not Found'))
    }

    const { data: sessionData } = req.session || {}
    if (!sessionData) return replyNotfound(reply)

    const allowAccess = allowedRoles.includes(sessionData.globalRole)
    if (!allowAccess) return replyNotfound(reply)

    ContextService.setGlobalContext({
        isAdminOperation: true,
        operatorId: sessionData.userId,

        userId: sessionData.userId
    })
}
