import { SubjectType } from '@generated/prisma/enums'
import { PairwiseCreateInput, PairwiseFindUniqueArgs, UserSelect } from '@generated/prisma/models'
import { db } from '@repo/index.repo'
import { structuredReturn } from '@util/common.util'
import { repoErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const insertPairwise = async (appId: string, subjectType: SubjectType, subjectId: string) => {
    logger.debug('repo/pairwise', 'Inserting pairwise', { appId, subjectType, subjectId })

    const insertData: PairwiseCreateInput =
        subjectType === 'user'
            ? { app: { connect: { id: appId } }, subjectType, user: { connect: { id: subjectId } } }
            : { app: { connect: { id: appId } }, subjectType, profile: { connect: { id: subjectId } } }

    const whereClause: PairwiseFindUniqueArgs['where'] =
        subjectType === 'user'
            ? { uniq_user_app: { userId: subjectId, appId } }
            : { uniq_profile_app: { profileId: subjectId, appId } }

    try {
        const insertResult = await db.pairwise.upsert({
            create: insertData,
            where: whereClause,
            update: {}
        })

        return structuredReturn(true, 200, 'Pairwise inserted successfully', insertResult)
    } catch (error) {
        return repoErrorHandler(error, 'repo/pairwise', 'Error inserting pairwise')
    }
}

export const readPairwise = async (appId: string, subjectType: SubjectType, subjectId: string) => {
    logger.debug('repo/pairwise', 'Reading pairwise by profile and app', { appId, subjectType, subjectId })

    const whereClause: PairwiseFindUniqueArgs['where'] =
        subjectType === 'user'
            ? { uniq_user_app: { appId, userId: subjectId } }
            : { uniq_profile_app: { appId, profileId: subjectId } }

    try {
        const pairwise = await db.pairwise.findUnique({
            where: whereClause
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

export const readPairwisedSubject = async (pairwiseId: string) => {
    logger.debug('repo/pairwise', 'Reading pairwise subject by ID', { pairwiseId })

    const userFields = {
        id: true,
        username: true,
        displayName: true,
        globalRole: true,
        email: true,
        status: true,
        statusReason: true
    } satisfies UserSelect

    try {
        const pairwise = await db.pairwise.findUnique({
            where: {
                id: pairwiseId
            },
            include: {
                user: {
                    select: userFields
                },
                profile: {
                    select: {
                        id: true,
                        status: true,
                        statusReason: true,
                        player: {
                            select: {
                                uuid: true,
                                playerName: true,
                                role: true
                            }
                        },
                        user: {
                            select: userFields
                        }
                    }
                }
            }
        })

        if (!pairwise) return structuredReturn(true, 404, 'Pairwise not found for the given ID')

        return structuredReturn(true, 200, 'Pairwise found', pairwise)
    } catch (error) {
        return repoErrorHandler(error, 'repo/pairwise', 'Error reading pairwise subject')
    }
}
