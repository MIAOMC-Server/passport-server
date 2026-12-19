import { AuditLogWhereInput } from '@generated/prisma/models'
import { AuditAction, AuditDetail } from '@passport-types/audit.type'
import { db } from '@repo/index.repo'
import { structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'

export const insertAuditLog = async (
    action: AuditAction,
    details: AuditDetail<AuditAction>,
    ipAddress?: string,
    userAgent?: string,
    userId?: string,
    profileId?: string,
    requestId?: string,
    operatorId?: string
): Promise<void> => {
    logger.debug('repo/audit', 'Inserting audit log', { action, userId, operatorId })

    try {
        await db.auditLog.create({
            data: {
                action,
                details,
                ipAddress,
                userAgent,
                userId,
                profileId,
                requestId,
                operatorId
            }
        })

        return
    } catch (err) {
        logger.error('repo/audit', 'Error inserting audit log', err)
        return
    }
}

export interface ReadAuditLogListFilters {
    userId?: string
    operatorId?: string
    profileId?: string
    action?: string
    actions?: string[]
    requestId?: string
    from?: Date
    to?: Date
}

export const readAuditLogList = async (offset: number = 0, limit: number = 20, filters?: ReadAuditLogListFilters) => {
    logger.debug('repo/audit', 'Reading audit logs', { offset, limit, filters })
    try {
        const timestampFilter =
            filters?.from || filters?.to
                ? {
                      ...(filters.from && { gte: filters.from }),
                      ...(filters.to && { lte: filters.to })
                  }
                : undefined

        const actionFilter =
            filters?.actions !== undefined && filters?.action
                ? { in: filters.actions, contains: filters.action, mode: 'insensitive' as const }
                : filters?.actions !== undefined
                  ? { in: filters.actions }
                  : filters?.action
                    ? { contains: filters.action, mode: 'insensitive' as const }
                    : undefined

        const where: AuditLogWhereInput = {
            ...(filters?.userId && { userId: filters.userId }),
            ...(filters?.operatorId && { operatorId: filters.operatorId }),
            ...(filters?.profileId && { profileId: filters.profileId }),
            ...(filters?.requestId && { requestId: filters.requestId }),
            ...(actionFilter && { action: actionFilter }),
            ...(timestampFilter && { timestamp: timestampFilter })
        }

        const [total, items] = await Promise.all([
            db.auditLog.count({ where }),
            db.auditLog.findMany({
                where,
                skip: offset,
                take: limit,
                orderBy: [{ timestamp: 'desc' }, { id: 'desc' }]
            })
        ])

        return structuredReturn(true, 200, 'Successfully read audit logs', {
            items,
            total,
            offset,
            limit
        })
    } catch (err) {
        logger.error('repo/audit', 'Error when reading audit logs', err)
        return structuredReturn(false, 500, 'Error when reading audit logs')
    }
}

export const readAuditLog = async (
    identifier: 'profile' | 'user' | 'request',
    value: string,
    offset: number = 0,
    limit: number = 10
) => {
    logger.debug('repo/audit', 'Reading audit logs', { identifier, value, offset, limit })
    const whereField =
        identifier === 'user'
            ? { userId: value }
            : identifier === 'request'
              ? { requestId: value }
              : { profileId: value }
    try {
        const auditLogs = await db.auditLog.findMany({
            where: {
                ...whereField
            },
            skip: offset,
            take: limit
        })
        if (auditLogs.length < 1) return structuredReturn(true, 200, 'Empty audit logs', null)

        return structuredReturn(true, 200, 'Successfully read audit logs', auditLogs)
    } catch (err) {
        logger.error('repo/audit', 'Error when reading audit logs', err)
        return structuredReturn(false, 500, 'Error when reading audit logs')
    }
}

export const readAuditLogByUser = async (userId: string, offset: number = 0, limit: number = 10) => {
    return readAuditLog('user', userId, offset, limit)
}

export const readAuditLogByProfile = async (profileId: string, offset: number = 0, limit: number = 10) => {
    return readAuditLog('profile', profileId, offset, limit)
}
