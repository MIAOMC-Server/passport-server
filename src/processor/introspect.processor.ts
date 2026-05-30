import { findApp, isProfileAuthorizedThisApp } from '@service/apps.service'
import { createIntrospect } from '@service/introspect.service'
import { PassportGuard } from '@service/passportguard.service'
import { isProfileExist } from '@service/profile.service'
import { structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const processIntrospectGeneration = async (profileId: string, appId: string) => {
    logger.debug('processor/introspect', 'Processing introspect token generation', { profileId, appId })
    try {
        const checkProfileIsExist = await isProfileExist(profileId)
        if (!checkProfileIsExist.status || !checkProfileIsExist.data)
            return structuredReturn(
                false,
                checkProfileIsExist.code || 404,
                checkProfileIsExist.message || 'Profile not found'
            )
        const checkAppIsExist = await findApp(appId)
        if (!checkAppIsExist.status || !checkAppIsExist.data)
            return structuredReturn(false, checkAppIsExist.code || 404, checkAppIsExist.message || 'App not found')

        // 冗余检查：Profile 是否授权了该 App
        const isProfileAllowed = await isProfileAuthorizedThisApp(profileId, appId)
        if (!isProfileAllowed) return structuredReturn(false, 403, 'This profile is not authorized to use this app')

        const guardDecision = await PassportGuard.evaluateAction('app.introspect.generate.attempt')
        if (!guardDecision.allowed)
            return structuredReturn(
                false,
                429,
                'Too many introspect token generation attempts. Please try again later.'
            )

        const generateResult = await createIntrospect(appId, profileId)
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
