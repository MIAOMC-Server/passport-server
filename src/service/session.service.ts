import { cache } from '@repo/cache.repo'
import { revokeIntrospectToken, updateIntrospectMapping } from '@service/introspect.service'
import { findUserPrimaryPlayer } from '@service/player.service'
import { findUser } from '@service/user.service'
import { currentTimestamp, generateHex, structuredReturn } from '@util/common.util'
import { appConfig } from '@util/getConfig.util'
import { logger } from '@util/logger.util'

const SESSION_EXPIRE_SECONDS = (appConfig('SESSION_EXPIRE_DAYS', 'number', 30) as number) * 24 * 3600
const SESSION_ROTATE_SECONDS = (appConfig('SESSION_ROTATE_DAYS', 'number', 14) as number) * 24 * 3600

export interface SessionData {
    user_id: string
    username: string
    is_primary: boolean
    create_at: number
    expire_at: number
    is_rotate: boolean
    rotated_at: number | null
    profile?: {
        profile_uuid: string
        profile_name: string
        profile_scope: string[]
        is_primary: boolean
    }
}

export const generateSession = async (
    userId: string,
    isPrimary: boolean,
    profile?: { profile_uuid: string; profile_name: string; profile_scope: string[]; is_primary: boolean }
) => {
    logger.debug('service/session', 'Generating session', { userId, isPrimary, profile })
    try {
        const current = currentTimestamp()
        const findResult = await findUser('id', userId)

        if (!findResult.status || !findResult.data) {
            return structuredReturn(false, 404, 'User not found')
        }

        const userName = findResult.data.username
        const structuredData: SessionData = {
            user_id: userId,
            username: userName,
            is_primary: isPrimary,
            create_at: current,
            expire_at: current + SESSION_EXPIRE_SECONDS,
            is_rotate: false,
            rotated_at: null,
            profile
        }

        for (let attempt = 0; attempt < 32; attempt++) {
            const { status, data: token } = generateHex(64)
            if (!status) return structuredReturn(false, 500, 'Error generating Session token')

            const structuredKey = `session:${token}`

            const insertResult = await cache.insertCache(
                structuredKey,
                structuredData,
                structuredData.expire_at - current,
                true
            )

            const structuredReturnData = {
                sessionToken: token as string,
                expireAt: structuredData.expire_at.toLocaleString() as string,
                isPrimary: structuredData.is_primary,
                profile: structuredData.profile
            }

            if (insertResult && token) {
                // 操作用户与 Session 的映射关系，方便后续进行批量撤销等操作
                await cache.setAdd(`user:session_mapping:${userId}`, token, SESSION_EXPIRE_SECONDS)

                return structuredReturn(true, 200, 'Session generated successfully', structuredReturnData)
            }
        }

        return structuredReturn(false, 500, 'Too many collisions')
    } catch (err) {
        logger.error('service/session', 'Error generating session', err)
        return structuredReturn(false, 500, 'Error generating session')
    }
}

export const findSessionData = async (sToken: string) => {
    logger.debug('service/session', 'Finding session data')

    try {
        const tokenData = await cache.readCache<SessionData>(`session:${sToken}`)
        if (!tokenData) return structuredReturn(false, 404, 'Session token not found')

        const current = currentTimestamp()
        if (current > tokenData.expire_at) return structuredReturn(false, 410, 'Session token has expired')
        let need_rotate = false
        if (tokenData.expire_at - current < SESSION_ROTATE_SECONDS) need_rotate = true

        if (!tokenData.profile) {
            const userPrimaryProfileResult = await findUserPrimaryPlayer(tokenData.user_id)
            if (userPrimaryProfileResult.status && userPrimaryProfileResult.data) {
                const profileData = {
                    profile_uuid: userPrimaryProfileResult.data.uuid,
                    profile_name: userPrimaryProfileResult.data.playerName,
                    profile_scope: [],
                    is_primary: userPrimaryProfileResult.data.isPrimary
                } satisfies SessionData['profile']
                tokenData.profile = profileData
            }
        }

        return structuredReturn(true, 200, 'Session token read successfully', { ...tokenData, need_rotate })
    } catch (err) {
        logger.error('service/session', 'Error reading S token', err)
        return structuredReturn(false, 500, 'Error reading session token')
    }
}

export const rotateSessionToken = async (sToken: string) => {
    logger.debug('service/session', 'Rotating session token', { token: sToken.slice(0, 8) + '....' })

    try {
        const tokenDataResult = await findSessionData(sToken)
        if (!tokenDataResult.status || !tokenDataResult.data) {
            return structuredReturn(
                false,
                tokenDataResult.code || 500,
                tokenDataResult.message || 'Error rotating token'
            )
        }

        const tokenData = tokenDataResult.data

        if (tokenData.is_rotate)
            // Todo: 向用户发送警告邮件，提示其 Token 已被多次使用，当前浏览器环境可能存在安全风险
            return structuredReturn(false, 400, 'Token has already been rotated')

        const current = currentTimestamp()

        if (current - tokenData.create_at > SESSION_EXPIRE_SECONDS - SESSION_ROTATE_SECONDS) {
            let playerInfo
            if (tokenData.profile)
                playerInfo = {
                    profile_uuid: tokenData.profile.profile_uuid,
                    profile_name: tokenData.profile.profile_name,
                    profile_scope: tokenData.profile.profile_scope
                } as SessionData['profile']

            // 第一步：先创建新的 Session。如果这步失败，直接中止，旧 Session 完全不受波及。
            const generateNew = await generateSession(tokenData.user_id, tokenData.is_primary, playerInfo)
            if (!generateNew.status || !generateNew.data) {
                return structuredReturn(
                    false,
                    generateNew.code || 500,
                    generateNew.message || 'Error rotating session token'
                )
            }

            // 第二步：将旧 Session 下的 Introspect 状态迁移到新 Session 上。
            // 如果此步失败，至多产生一个没被客户端接管的新 Session 垃圾，旧的依然安全。
            const mappingResult = await updateIntrospectMapping(sToken, generateNew.data.sessionToken)
            if (!mappingResult.status) {
                logger.error('service/session', 'Failed to migrate introspect mapping during session rotation', {
                    mappingResult
                })
                return structuredReturn(
                    false,
                    mappingResult.code || 500,
                    mappingResult.message || 'Error migrating introspect mapping'
                )
            }

            // 第三步：最终确认（Commit）。一切就绪后，标记旧 Session 为已轮换，并赋予其 5 分钟的恩典期（Grace Period）
            const updateTokenData = await cache.updateCache(
                `session:${sToken}`,
                { ...tokenData, is_rotate: true, rotated_at: current, expire_at: current + 5 * 60 },
                5 * 60
            )
            if (!updateTokenData) return structuredReturn(false, 500, 'Error marking old session as rotated')

            return structuredReturn(true, 200, 'Session token rotated successfully', generateNew.data)
        }

        return structuredReturn(false, 400, 'Token rotation conditions not met')
    } catch (err) {
        logger.error('service/session', 'Error rotating session token', err)
        return structuredReturn(false, 500, 'Error rotating session token')
    }
}

export const revokeSessionToken = async (token: string) => {
    logger.debug('service/session', 'Revoking session token', { token: token.slice(0, 8) + '....' })

    try {
        const tokenDataResult = await findSessionData(token)
        if (tokenDataResult.status && tokenDataResult.data) {
            await cache.setRemove(`user:session_mapping:${tokenDataResult.data.user_id}`, token)
        }

        // 撤销与该 Session 关联的所有 Introspect Token
        const associatedIntrospectToken = await cache.setMembers(`session:introspect_mapping:${token}`)
        if (associatedIntrospectToken && associatedIntrospectToken.length > 0) {
            for (const introspectToken of associatedIntrospectToken) {
                await revokeIntrospectToken(introspectToken)
            }
            // 清理关联映射
            await cache.removeCache(`session:introspect_mapping:${token}`)
        }

        const deleteResult = await cache.removeCache(`session:${token}`)
        if (!deleteResult) {
            return structuredReturn(false, 404, 'Session token not found or already revoked')
        }
        return structuredReturn(true, 200, 'Session token revoked successfully')
    } catch (err) {
        logger.error('service/session', 'Error revoking session token', err)
        return structuredReturn(false, 500, 'Error revoking session token')
    }
}

export const revokeAllSession = async (includeCurrent: boolean, currentSession: string) => {
    logger.debug('service/session', 'Revoking all session tokens', {
        includeCurrent,
        currentSession: currentSession.slice(0, 8) + '....'
    })

    try {
        const tokenDataResult = await findSessionData(currentSession)
        if (!tokenDataResult.status || !tokenDataResult.data) {
            return structuredReturn(
                false,
                tokenDataResult.code || 500,
                tokenDataResult.message || 'Error finding current session data'
            )
        }

        const userId = tokenDataResult.data.user_id
        const allSessions = await cache.setMembers(`user:session_mapping:${userId}`)

        if (!allSessions || allSessions.length === 0) {
            return structuredReturn(true, 200, 'No sessions found to revoke')
        }

        let revokedCount = 0
        for (const session of allSessions) {
            if (!includeCurrent && session === currentSession) {
                continue
            }
            await revokeSessionToken(session)
            revokedCount++
        }

        return structuredReturn(true, 200, 'Sessions revoked successfully', { revokedCount })
    } catch (err) {
        logger.error('service/session', 'Error revoking all session tokens', err)
        return structuredReturn(false, 500, 'Error revoking all session tokens')
    }
}

export const updateSession = async (token: string, newData: Partial<SessionData>) => {
    logger.debug('service/session', 'Updating session data')
    try {
        const existingDataResult = await findSessionData(token)
        if (!existingDataResult.status || !existingDataResult.data)
            return structuredReturn(
                false,
                existingDataResult.code || 500,
                existingDataResult.message || 'Error finding session'
            )

        const updatedData = { ...existingDataResult.data, ...newData }

        const ttl = existingDataResult.data.expire_at - currentTimestamp()
        if (ttl <= 0) return structuredReturn(false, 410, 'Session token has expired')

        const updateResult = await cache.updateCache(`session:${token}`, updatedData as object, ttl)
        if (!updateResult) return structuredReturn(false, 500, 'Error updating session data')

        return structuredReturn(true, 200, 'Session data updated successfully')
    } catch (err) {
        logger.error('service/session', 'Error updating session data', err)
        return structuredReturn(false, 500, 'Error updating session data')
    }
}

export const updateSessionMapping = async () => {}
