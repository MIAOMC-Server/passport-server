import { db } from '@repo/index.repo'
import { structuredReturn } from '@util/common.util'
import { repoErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const insertPairwise = async (profileId: string, appId: string, mailMask?: string) => {
    logger.debug('repo/pairwise', 'Inserting pairwise', { profileId, appId, mailMask })
    try {
        const insertResult = await db.pairwise.create({
            data: {
                profile: { connect: { id: profileId } },
                app: { connect: { id: appId } },
                mailMask: mailMask ?? null
            }
        })

        return structuredReturn(true, 200, 'Pairwise inserted successfully', insertResult)
    } catch (error) {
        return repoErrorHandler(error, 'repo/pairwise', 'Error inserting pairwise')
    }
}

export const readPairwiseByProfileAndApp = async (profileId: string, appId: string) => {
    logger.debug('repo/pairwise', 'Reading pairwise by profile and app', { profileId, appId })
    try {
        const pairwise = await db.pairwise.findUnique({
            where: {
                uniq_profile_app: {
                    profileId,
                    appId
                }
            }
        })

        if (!pairwise) return structuredReturn(true, 404, 'Pairwise not found for the given profile and app')

        return structuredReturn(true, 200, 'Pairwise found', pairwise)
    } catch (error) {
        return repoErrorHandler(error, 'repo/pairwise', 'Error reading pairwise by profile')
    }
}

export const batchDeletePairwiseByApp = async (appId: string) => {
    logger.debug('repo/pairwise', 'Batch deleting pairwise by app', { appId })

    try {
        const deleteResult = await db.pairwise.deleteMany({
            where: {
                appId: appId
            }
        })

        return structuredReturn(true, 200, 'Pairwise deleted successfully', { deletedCount: deleteResult.count })
    } catch (error) {
        return repoErrorHandler(error, 'repo/pairwise', 'Error batch deleting pairwise by app')
    }
}

export const readPairwiseById = async (pairwiseId: string) => {
    logger.debug('repo/pairwise', 'Reading pairwise by ID', { pairwiseId })
    try {
        const pairwise = await db.pairwise.findUnique({
            where: {
                id: pairwiseId
            }
        })

        if (!pairwise) return structuredReturn(true, 404, 'Pairwise not found for the given ID')

        return structuredReturn(true, 200, 'Pairwise found', pairwise)
    } catch (error) {
        return repoErrorHandler(error, 'repo/pairwise', 'Error reading pairwise by ID')
    }
}

export const readProfileByPairwiseId = async (pairwiseId: string) => {
    logger.debug('repo/pairwise', 'Reading profile by pairwise ID', { pairwiseId })

    try {
        const pairwise = await db.pairwise.findUnique({
            where: {
                id: pairwiseId
            },
            include: {
                profile: {
                    include: {
                        player: true
                    }
                }
            }
        })

        if (!pairwise) return structuredReturn(true, 404, 'Pairwise not found for the given ID')

        return structuredReturn(true, 200, 'Profile found for pairwise ID', pairwise.profile)
    } catch (error) {
        return repoErrorHandler(error, 'repo/pairwise', 'Error reading profile by pairwise ID')
    }
}
