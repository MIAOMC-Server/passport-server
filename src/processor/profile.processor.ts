import { Player, Profile } from '@generated/prisma/browser'
import { AuditService } from '@service/audit.service'
import { findProfileListByUser, findProfileWithPlayer } from '@service/profile.service'
import { SessionData } from '@service/session.service'
import { structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const processProfileFetchList = async (sessionData: SessionData) => {
    logger.debug('processor/profile', 'Processing profile fetch list', { userId: sessionData.userId })

    try {
        const fetchResult = await processListAvailableProfiles(sessionData)
        if (!fetchResult.status || !fetchResult.data)
            return structuredReturn(false, fetchResult.code, fetchResult.message)

        const profiles = fetchResult.data.isPrimary ? fetchResult.data.profiles : [fetchResult.data.profile]

        return structuredReturn(true, 200, 'Profile list fetched successfully', {
            profiles
        })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/profile', 'Error processing profile fetch list')
    }
}

export type AvailableProfilesData =
    | {
          isPrimary: false
          profile: ProfileWithPlayer
      }
    | {
          isPrimary: true
          profiles: ProfileWithPlayer[]
      }

type ProfileWithPlayer = Profile & { player: Player | null }
export const processListAvailableProfiles = async (sessionData: SessionData) => {
    logger.debug('processor/profile', 'Processing list available profiles', { userId: sessionData.userId })

    try {
        const isPrimary = sessionData.isPrimary
        const userId = sessionData.userId

        if (!isPrimary) {
            const currentProfileId = sessionData.currentProfile?.profileId || null
            if (!currentProfileId) {
                AuditService.recordAudit({
                    action: 'system.process.error',
                    details: {
                        type: 'dataInconsistency',
                        scope: 'processor/profile.processListAvailableProfiles',
                        errorMessage:
                            'Current session does not have an associated profile, but is not a Primary Session'
                    },
                    userId: sessionData.userId
                })

                return structuredReturn(false, 500, 'Data inconsistency: Non-primary session without a current profile')
            }

            const findProfileResult = await findProfileWithPlayer(currentProfileId)
            if (!findProfileResult.status || !findProfileResult.data)
                return structuredReturn(false, findProfileResult.code, findProfileResult.message)

            return structuredReturn(true, 200, 'Available profile fetched successfully', {
                isPrimary: false,
                profile: findProfileResult.data satisfies ProfileWithPlayer
            } satisfies AvailableProfilesData)
        }

        const findProfileListResult = await findProfileListByUser(userId)
        if (!findProfileListResult.status || !findProfileListResult.data)
            return structuredReturn(false, findProfileListResult.code, findProfileListResult.message)

        // 理论上每个用户至少有一个 Profile，除非数据库数据异常
        if (findProfileListResult.data.length < 1) {
            AuditService.recordAudit({
                action: 'system.process.error',
                details: {
                    type: 'dataInconsistency',
                    scope: 'processor/profile.processListAvailableProfiles',
                    errorMessage: 'User has no associated profiles, but is a Primary Session'
                },
                userId: sessionData.userId
            })

            return structuredReturn(false, 500, 'Data inconsistency: User has no associated profiles')
        }

        return structuredReturn(true, 200, 'Available profiles fetched successfully', {
            isPrimary: true,
            profiles: findProfileListResult.data satisfies ProfileWithPlayer[]
        } satisfies AvailableProfilesData)
    } catch (error) {
        return serviceErrorHandler(error, 'processor/profile', 'Error processing list available profiles')
    }
}

export const processProfileAvailabilityCheck = async (sessionData: SessionData, profileId: string) => {
    logger.debug('processor/profile', 'Processing profile availability check', {
        userId: sessionData.userId,
        profileId
    })

    try {
        const isPrimary = sessionData.isPrimary
        const userId = sessionData.userId

        if (!isPrimary) {
            const currentProfileId = sessionData.currentProfile?.profileId || null
            if (!currentProfileId) {
                AuditService.recordAudit({
                    action: 'system.process.error',
                    details: {
                        type: 'dataInconsistency',
                        scope: 'processor/profile.processProfileAvailabilityCheck',
                        errorMessage:
                            'Current session does not have an associated profile, but is not a Primary Session'
                    },
                    userId: sessionData.userId
                })

                return structuredReturn(false, 500, 'Data inconsistency: Non-primary session without a current profile')
            }

            const findCurrentProfile = await findProfileWithPlayer(currentProfileId)
            if (!findCurrentProfile.status || !findCurrentProfile.data)
                return structuredReturn(false, findCurrentProfile.code, findCurrentProfile.message)

            if (findCurrentProfile.data.userId !== userId) {
                // 这十分奇怪，理论上不可能发生，除非数据库数据异常
                AuditService.recordAudit({
                    action: 'system.process.error',
                    details: {
                        type: 'dataInconsistency',
                        scope: 'processor/profile.processProfileAvailabilityCheck',
                        errorMessage:
                            'Current profile does not belong to the current user, but is associated with the session'
                    },
                    userId: sessionData.userId
                })
            }

            if (currentProfileId !== profileId) {
                return structuredReturn(false, 403, 'Forbidden: Profile does not belong to the current session', {
                    available: false,
                    ultraVires: true
                })
            }

            return structuredReturn(true, 200, 'Profile is available for the current session', {
                available: true,
                ultraVires: false
            })
        }

        const findProfileResult = await findProfileWithPlayer(profileId)
        if (!findProfileResult.status || !findProfileResult.data)
            return structuredReturn(false, findProfileResult.code, findProfileResult.message)

        const profile = findProfileResult.data

        if (profile.userId !== userId) {
            return structuredReturn(false, 403, 'Forbidden: Profile does not belong to the current user', {
                available: false,
                ultraVires: true
            })
        }

        return structuredReturn(true, 200, 'Profile is available for the current user', {
            available: true,
            ultraVires: false
        })
    } catch (error) {
        return serviceErrorHandler(error, 'processor/profile', 'Error processing profile availability check')
    }
}
