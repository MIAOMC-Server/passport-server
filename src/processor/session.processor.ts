import { AuditService } from '@service/audit.service'
import { verifyPasswd } from '@service/auth.service'
import { PassportGuard } from '@service/passportguard.service'
import { findProfileWithPlayer } from '@service/profile.service'
import { createSession, editSession, SessionData } from '@service/session.service'
import { findUser } from '@service/user.service'
import { structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

export const processSessionGeneration = async (identifier: 'email' | 'username' | 'profileId', value: string) => {
    logger.debug('processor/session', 'Processing session generation', { identifier })
    let isPrimary: boolean
    let userId: string

    try {
        if (identifier === 'profileId') {
            // 通过 profileId 生成 Session 的流程
            const findResult = await findProfileWithPlayer(value)
            if (!findResult.status || !findResult.data) {
                // PassportGuard 计数操作
                void PassportGuard.count('session.generate.failed')

                // 审计操作 system.user.session.generate.failed
                AuditService.recordAudit({
                    action: 'system.user.session.generate.failed',
                    details: {
                        identifier: `${identifier}:${value}`,
                        errorReason: findResult.message || 'profile_not_found'
                    },
                    profileId: value
                })
                return structuredReturn(false, findResult.code || 404, findResult.message || 'Profile not found')
            }

            if (!findResult.data.player) {
                return structuredReturn(
                    false,
                    500,
                    'Data inconsistency: profile found but associated player data is missing - please contact support'
                )
            }

            isPrimary = findResult.data.isPrimary
            userId = findResult.data.userId

            const evaluateResult = await PassportGuard.evaluateAction('session.generate.attempt')
            if (!evaluateResult.allowed)
                return structuredReturn(false, 429, 'Too many session generation attempts. Please try again later.')

            const generateResult = await createSession('id', userId, isPrimary, findResult.data.id)
            if (!generateResult.status || !generateResult.data) {
                void PassportGuard.count('session.generate.failed')
                AuditService.recordAudit({
                    action: 'system.user.session.generate.failed',
                    details: { identifier, errorReason: generateResult.message || 'session_generation_failed' },
                    profileId: value,
                    userId
                })
                return structuredReturn(
                    false,
                    generateResult.code || 500,
                    generateResult.message || 'Failed to generate session'
                )
            }

            AuditService.recordAudit({
                action: 'system.user.session.generate.success',
                details: { userId, profileId: findResult.data.id },
                userId,
                profileId: findResult.data.id
            })

            return structuredReturn(true, 200, 'Session generated successfully', generateResult.data)
        } else {
            // 通过 email 或 username 生成 Session 的流程
            const findResult = await findUser(identifier, value)
            if (!findResult.status || !findResult.data) {
                // PassportGuard 计数操作
                PassportGuard.count('session.generate.failed')

                // 审计操作 system.user.session.generate.failed
                AuditService.recordAudit({
                    action: 'system.user.session.generate.failed',
                    details: {
                        identifier: `${identifier}:${value}`,
                        errorReason: findResult.message || 'user_not_found'
                    },
                    userId: identifier === 'email' ? undefined : value
                })
                return structuredReturn(false, findResult.code || 404, findResult.message || 'User not found')
            }

            userId = findResult.data.id
            isPrimary = true

            const evaluateResult = await PassportGuard.evaluateAction('session.generate.attempt')
            if (!evaluateResult.allowed)
                return structuredReturn(false, 429, 'Too many session generation attempts. Please try again later.')

            const generateResult = await createSession('id', userId, isPrimary)
            if (!generateResult.status || !generateResult.data) {
                PassportGuard.count('session.generate.failed')
                AuditService.recordAudit({
                    action: 'system.user.session.generate.failed',
                    details: { identifier, errorReason: generateResult.message || 'session_generation_failed' },
                    userId
                })
                return structuredReturn(
                    false,
                    generateResult.code || 500,
                    generateResult.message || 'Failed to generate session'
                )
            }

            AuditService.recordAudit({
                action: 'system.user.session.generate.success',
                details: { userId },
                userId
            })

            return structuredReturn(true, 200, 'Session generated successfully', generateResult.data)
        }
    } catch (error) {
        AuditService.recordAudit({
            action: 'system.user.session.generate.failed',
            details: { identifier, errorReason: error instanceof Error ? error.message : 'Unknown error' },
            profileId: identifier === 'profileId' ? value : undefined,
            userId: identifier === 'profileId' ? undefined : value
        })
        return serviceErrorHandler(error, 'processor/session', 'Error processing session generation')
    }
}

export const processSessionElevation = async (session: { token: string; data: SessionData }, password: string) => {
    logger.debug('processor/session', 'Processing session elevation', { sessionToken: session.token.slice(-4) })
    const { token: sessionToken, data: sessionData } = session
    if (sessionData.isPrimary) {
        PassportGuard.count('session.elevation.attempt')
        return structuredReturn(true, 200, 'Session is already primary, no elevation needed')
    }

    try {
        const evaluateResult = await PassportGuard.evaluateAction('session.elevation.attempt')
        if (!evaluateResult.allowed)
            return structuredReturn(false, 429, 'Too many session elevation attempts. Please try again later.')

        const verifyPasswdResult = await verifyPasswd('id', sessionData.userId, password)
        if (!verifyPasswdResult.status || !verifyPasswdResult.data?.compare) {
            // 密码验证失败，计数 session.elevation.failed
            PassportGuard.count('session.elevation.failed')

            AuditService.recordAudit({
                action: 'user.session.elevation.failed',
                details: {
                    userId: sessionData.userId,
                    errorReason: verifyPasswdResult.message || 'password_verification_failed'
                },
                userId: sessionData.userId,
                profileId: sessionData.currentProfile?.profileId
            })

            return structuredReturn(
                false,
                verifyPasswdResult.code || 400,
                verifyPasswdResult.message || 'Password verification failed'
            )
        }

        const elevateResult = await editSession(sessionToken, { isPrimary: true })
        if (!elevateResult.status || !elevateResult.data) {
            // 编辑失败，不应该计数 session.elevation.failed，因为这可能是一个暂时的系统问题
            AuditService.recordAudit({
                action: 'system.process.error',
                details: {
                    type: 'unexpectedResult',
                    scope: 'processor/session.processSessionElevation',
                    errorMessage: elevateResult.message || 'session_elevation_failed'
                },
                userId: sessionData.userId,
                profileId: sessionData.currentProfile?.profileId
            })
            return structuredReturn(
                false,
                elevateResult.code || 500,
                elevateResult.message || 'Failed to elevate session to primary'
            )
        }

        AuditService.recordAudit({
            action: 'user.session.elevation.success',
            details: { userId: sessionData.userId },
            userId: sessionData.userId,
            profileId: sessionData.currentProfile?.profileId
        })
        return structuredReturn(true, 200, 'Session elevated to primary successfully', elevateResult.data)
    } catch (error) {
        return serviceErrorHandler(error, 'processor/session', 'Error processing session elevation')
    }
}
