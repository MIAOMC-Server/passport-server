import { SubjectType } from '@generated/prisma/enums'
import { findApp, isSubjectAuthorizedThisApp } from '@service/app.service'
import { createIntrospect } from '@service/introspect.service'
import { PassportGuard } from '@service/passportguard.service'
import { structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const processIntrospectGeneration = async (appId: string, subjectType: SubjectType, subjectId: string) => {
    logger.debug('processor/introspect', 'Processing introspect token generation', { profileId: subjectId, appId })
    try {
        const checkAppIsExist = await findApp(appId)
        if (!checkAppIsExist.status || !checkAppIsExist.data)
            return structuredReturn(false, checkAppIsExist.code || 404, checkAppIsExist.message || 'App not found')

        // 冗余检查：是否授权了该 App
        const isProfileAllowed = await isSubjectAuthorizedThisApp(appId, subjectType, subjectId)

        if (!isProfileAllowed.status) return structuredReturn(false, isProfileAllowed.code, isProfileAllowed.message)

        if (!isProfileAllowed.data?.authorized)
            return structuredReturn(false, 403, 'This profile is not authorized to use this app')

        const guardDecision = await PassportGuard.evaluateAction('app.introspect.generate.attempt')
        if (!guardDecision.allowed)
            return structuredReturn(
                false,
                429,
                'Too many introspect token generation attempts. Please try again later.'
            )

        const generateResult = await createIntrospect(appId, subjectType, subjectId)
        if (!generateResult.status || !generateResult.data)
            return structuredReturn(
                false,
                generateResult.code || 500,
                generateResult.message || 'Error generating introspect token'
            )

        return structuredReturn(true, 200, 'Introspect token generated successfully', generateResult.data)
    } catch (error) {
        return serviceErrorHandler(error, 'processor/introspect', 'Error processing introspect token generation')
    }
}
