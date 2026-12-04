import { SecurityAuditLogWhereInput } from '@generated/prisma/models'
import { SecurityAuditAction, SecurityAuditDetail } from '@passport-types/audit.type'
import { db } from '@repo/index.repo'
import { structuredReturn } from '@util/common.util'
import { repoErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const insertSecurityAuditLog = async <A extends SecurityAuditAction>(
    action: A,
    details: SecurityAuditDetail<A>,
    ipAddress?: string,
    userAgent?: string,
    requestId?: string
): Promise<void> => {
    logger.debug('repo/security-audit', 'Inserting security audit log', { action, ipAddress })

    try {
        await db.securityAuditLog.create({
            data: {
                action,
                details,
                ipAddress,
                userAgent,
                requestId
            }
        })
    } catch (err) {
        logger.error('repo/security-audit', 'Error inserting security audit log', err)
    }
}

export interface ReadSecurityAuditLogListFilters {
    action?: string
    ipAddress?: string
    requestId?: string
    from?: Date
    to?: Date
}

export const readSecurityAuditLogList = async (
    offset: number = 0,
    limit: number = 20,
    filters?: ReadSecurityAuditLogListFilters
) => {
    logger.debug('repo/security-audit', 'Reading security audit logs', { offset, limit, filters })

    try {
        const timestampFilter =
            filters?.from || filters?.to
                ? {
                      ...(filters.from && { gte: filters.from }),
                      ...(filters.to && { lte: filters.to })
                  }
                : undefined

        const where: SecurityAuditLogWhereInput = {
            ...(filters?.action && { action: { contains: filters.action, mode: 'insensitive' } }),
            ...(filters?.ipAddress && { ipAddress: { contains: filters.ipAddress, mode: 'insensitive' } }),
            ...(filters?.requestId && { requestId: filters.requestId }),
            ...(timestampFilter && { timestamp: timestampFilter })
        }

        const [total, items] = await Promise.all([
            db.securityAuditLog.count({ where }),
            db.securityAuditLog.findMany({
                where,
                skip: offset,
                take: limit,
                orderBy: [{ timestamp: 'desc' }, { id: 'desc' }]
            })
        ])

        return structuredReturn(true, 200, 'Security audit logs retrieved successfully', {
            items,
            total,
            offset,
            limit
        })
    } catch (error) {
        return repoErrorHandler(error, 'repo/security-audit', 'Error reading security audit logs')
    }
}
