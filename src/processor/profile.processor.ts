import { AuditService } from '@service/audit.service'
import { findProfileListByUser, findProfileWithPlayer } from '@service/profile.service'
import { SessionData } from '@service/session.service'
import { structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const processProfileFetchList = async (sessionData: SessionData) => {
    logger.debug('processor/profile', 'Processing profile fetch list', { userId: sessionData.userId })

    try {
        // 获取当前必要变量
        const isPrimary = sessionData.isPrimary
        const userId = sessionData.userId
        const currentProfileId = sessionData.currentProfile?.profileId || null

        if (!isPrimary && !currentProfileId) {
            AuditService.recordAudit({
                action: 'system.process.error',
                details: {
                    type: 'dataInconsistency',
                    scope: 'processor/profile.processProfileFetchList',
                    errorMessage: 'Current session does not have an associated profile, but is not a Primary Session'
                },
                userId: sessionData.userId
            })

            return structuredReturn(false, 500, 'Data inconsistency: Non-primary session without a current profile')
        }

        let profiles = null
        // 非 Primary Session 仅返回当前 Profile
        if (!isPrimary) {
            const findProfileResult = await findProfileWithPlayer(currentProfileId!)
            if (!findProfileResult.status || !findProfileResult.data)
                return structuredReturn(false, findProfileResult.code, findProfileResult.message)

            profiles = [findProfileResult.data]
        } else {
            // Primary Session 返回所有 Profile
            const findProfileListResult = await findProfileListByUser(userId)
            if (!findProfileListResult.status || !findProfileListResult.data)
                return structuredReturn(false, findProfileListResult.code, findProfileListResult.message)

            profiles = findProfileListResult.data
        }

        return structuredReturn(true, 200, 'Profile list fetched successfully', {
            profiles
        })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/profile', 'Error processing profile fetch list')
    }
}
