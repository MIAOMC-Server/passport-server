import { AuditAction, AuditDetail, SecurityAuditAction, SecurityAuditDetail } from '@passport-types/audit.type'
import {
    insertAuditLog,
    readAuditLogByProfile,
    readAuditLogByUser,
    readAuditLogList,
    ReadAuditLogListFilters
} from '@repo/audit.repo'
import {
    insertSecurityAuditLog,
    readSecurityAuditLogList,
    ReadSecurityAuditLogListFilters
} from '@repo/audit.security.repo'
import * as indexRepo from '@repo/index.repo'
import { ContextService } from '@service/context.service'
import { structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'

interface AuditRecordData<A extends AuditAction = AuditAction> {
    action: A
    details: AuditDetail<A>
    ipAddress?: string
    userAgent?: string
    userId?: string
    profileId?: string
    operatorId?: string // 允许手动传入覆盖 Context 中的值
    requestId?: string
}

class AuditServiceClass {
    recordAudit<A extends AuditAction>(data: AuditRecordData<A>): void {
        const ctx = ContextService.getGlobalContext()

        // 提取最终要写入的字段，优先使用手动传入的 data，其次使用 ctx 中的上下文
        const ipAddress = data.ipAddress ?? ctx?.ipAddress
        const userAgent = data.userAgent ?? ctx?.userAgent
        const userId = data.userId ?? ctx?.userId
        const profileId = data.profileId ?? ctx?.profileId
        const operatorId = data.operatorId ?? ctx?.operatorId
        const requestId = data.requestId ?? ctx?.requestId

        // 自动为管理员操作添加 admin. 前缀：如果 ctx 标记为 admin 操作且提供了 operatorId，但 action 没有 admin. 前缀，则自动拼接
        let action = data.action as string
        if (ctx?.isAdminOperation && operatorId && !action.startsWith('admin.')) {
            action = `admin.${action}`
        }

        // 强校验：管理员操作必须有 operatorId
        if (action.startsWith('admin.') || ctx?.isAdminOperation) {
            if (!operatorId) {
                logger.critical('service/audit', 'Admin operations require an operatorId', { data, ctx })
            }
        }

        // operatorId 通过 details 中的 operatorId 字段或 ctx 自动附加，这里注入到 details 中
        const details = operatorId ? { ...data.details, operatorId } : data.details

        const executeWrite = () => {
            // 脱离外层事务上下文异步落库，避免 fire-and-forget 的审计 INSERT 污染或滞留于即将提交/回滚的 Prisma tx
            const runWrite = () =>
                insertAuditLog(
                    action as AuditAction,
                    details as AuditDetail<A>,
                    ipAddress,
                    userAgent,
                    userId,
                    profileId,
                    requestId,
                    operatorId
                )
            const writePromise =
                typeof indexRepo.runOutsideTransaction === 'function'
                    ? indexRepo.runOutsideTransaction(runWrite)
                    : runWrite()
            writePromise.catch((err) => {
                logger.error('service/audit', 'Failed to insert audit log', { err, data })
            })
        }

        // 失败与系统异常类审计即使事务回滚也应立刻落库；其余成功/状态变更审计在事务内时延后至 commit 后执行，回滚时自动丢弃
        const isFailureOrErrorAudit = action.endsWith('.failed') || action === 'system.process.error'
        const deferred =
            !isFailureOrErrorAudit &&
            typeof indexRepo.onTransactionCommit === 'function' &&
            indexRepo.onTransactionCommit(executeWrite)

        if (!deferred) {
            executeWrite()
        }
    }

    async findAuditByUser(userId: string, offset: number = 0, limit: number = 10) {
        if (limit > 500) return structuredReturn(false, 400, 'Limit cannot exceed 500')
        return await readAuditLogByUser(userId, offset, limit)
    }

    async findAuditByProfile(profileId: string, offset: number = 0, limit: number = 10) {
        if (limit > 500) return structuredReturn(false, 400, 'Limit cannot exceed 500')
        return await readAuditLogByProfile(profileId, offset, limit)
    }

    async listAudits(offset: number = 0, limit: number = 20, filters?: ReadAuditLogListFilters) {
        if (limit > 500) return structuredReturn(false, 400, 'Limit cannot exceed 500')
        return await readAuditLogList(offset, limit, filters)
    }

    async listSecurityAudits(offset: number = 0, limit: number = 20, filters?: ReadSecurityAuditLogListFilters) {
        if (limit > 500) return structuredReturn(false, 400, 'Limit cannot exceed 500')
        return await readSecurityAuditLogList(offset, limit, filters)
    }

    recordSecurityLog<A extends SecurityAuditAction>(data: {
        action: A
        details: SecurityAuditDetail<A>
        ipAddress?: string
        userAgent?: string
        requestId?: string
    }): void {
        const ctx = ContextService.getGlobalContext()

        const ipAddress = data.ipAddress ?? ctx?.ipAddress
        const userAgent = data.userAgent ?? ctx?.userAgent
        const requestId = data.requestId ?? ctx?.requestId

        const runWrite = () => insertSecurityAuditLog(data.action, data.details, ipAddress, userAgent, requestId)
        const writePromise =
            typeof indexRepo.runOutsideTransaction === 'function'
                ? indexRepo.runOutsideTransaction(runWrite)
                : runWrite()
        writePromise.catch((err) => {
            logger.error('service/audit', 'Failed to insert security audit log', { err, data })
        })
    }
}

export const AuditService = new AuditServiceClass()
