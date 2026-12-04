import { AppStatus, ProfileStatus, UserStatus } from '@generated/prisma/enums'
import { db } from '@repo/index.repo'
import { structuredReturn } from '@util/common.util'
import { repoErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const readAdminOverviewStats = async () => {
    logger.debug('repo/admin', 'Reading admin overview stats')

    try {
        const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000)

        const [usersByStatus, profilesByStatus, totalPlayers, appsByStatus, auditsLast24h, securityAuditsLast24h] =
            await Promise.all([
                db.user.groupBy({
                    by: ['status'],
                    where: { deletedAt: null },
                    _count: { _all: true }
                }),
                db.profile.groupBy({
                    by: ['status'],
                    where: { deletedAt: null },
                    _count: { _all: true }
                }),
                db.player.count(),
                // App 软删除时 status 与 deletedAt 同时写入，这里不能再按 deletedAt 过滤，否则 deleted 永远为 0
                db.app.groupBy({
                    by: ['status'],
                    _count: { _all: true }
                }),
                db.auditLog.count({
                    where: { timestamp: { gte: since24h } }
                }),
                db.securityAuditLog.count({
                    where: { timestamp: { gte: since24h } }
                })
            ])

        const userStatusMap: Record<UserStatus, number> = {
            active: 0,
            inactive: 0,
            suspended: 0,
            banned: 0
        }
        let totalUsers = 0
        for (const row of usersByStatus) {
            userStatusMap[row.status] = row._count._all
            totalUsers += row._count._all
        }

        const profileStatusMap: Record<ProfileStatus, number> = {
            active: 0,
            inactive: 0,
            suspended: 0,
            banned: 0
        }
        let totalProfiles = 0
        for (const row of profilesByStatus) {
            profileStatusMap[row.status] = row._count._all
            totalProfiles += row._count._all
        }

        const appStatusMap: Record<AppStatus, number> = {
            active: 0,
            inactive: 0,
            suspended: 0,
            deleted: 0
        }
        // total 只统计未删除的 App，byStatus.deleted 单独反映已删除数量
        let totalApps = 0
        for (const row of appsByStatus) {
            appStatusMap[row.status] = row._count._all
            if (row.status !== 'deleted') totalApps += row._count._all
        }

        return structuredReturn(true, 200, 'Admin overview stats retrieved successfully', {
            users: {
                total: totalUsers,
                byStatus: userStatusMap
            },
            profiles: {
                total: totalProfiles,
                byStatus: profileStatusMap
            },
            players: {
                total: totalPlayers
            },
            apps: {
                total: totalApps,
                byStatus: appStatusMap
            },
            audits: {
                last24h: auditsLast24h,
                securityLast24h: securityAuditsLast24h
            }
        })
    } catch (error) {
        return repoErrorHandler(error, 'repo/admin', 'Error reading admin overview stats')
    }
}
