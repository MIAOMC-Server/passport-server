import { cache } from '@repo/cache.repo'
import { findPlayer } from '@service/player.service'
import { currentTimestamp, generateHex, structuredReturn } from '@util/common.util'
import { appConfig } from '@util/getConfig.util'
import { logger } from '@util/logger.util'

const INTROSPECT_EXPIRE_SECONDS = (appConfig('INTROSPECT_EXPIRE_DAYS', 'number', 7) as number) * 24 * 3600
const INTROSPECT_ROTATE_SECONDS = (appConfig('INTROSPECT_ROTATE_DAYS', 'number', 3) as number) * 24 * 3600

export interface IntrospectTokenData {
    user_id: string
    profile: {
        profile_uuid: string
        profile_name: string
        profile_scope: string[]
    }

    is_primary: boolean
    is_rotate: boolean
    rotated_at: number | null
    create_at: number
    expire_at: number
    client_name: string
    need_rotate: boolean
    session_token: string
}

export const generateIntrospectToken = async (
    player: { uuid: string; playerName: string; isPrimary: boolean; scope: string[] },
    clientName: string,
    sessionToken: string
) => {
    logger.debug('service/introspect', 'Generating introspect token')

    try {
        const current = currentTimestamp()

        const userIdResult = await findPlayer('uuid', player.uuid)
        if (!userIdResult.status || !userIdResult.data) return structuredReturn(false, 404, 'Player not found')

        const structuredData: IntrospectTokenData = {
            user_id: userIdResult.data.userId,
            profile: {
                profile_uuid: player.uuid,
                profile_name: player.playerName,
                profile_scope: player.scope
            },
            is_primary: player.isPrimary,
            is_rotate: false,
            rotated_at: null,
            create_at: current,
            expire_at: current + INTROSPECT_EXPIRE_SECONDS,
            client_name: clientName,
            need_rotate: false,
            session_token: sessionToken
        }

        for (let attempt = 0; attempt < 32; attempt++) {
            const { status, data: token } = generateHex(64)
            if (!status) return structuredReturn(false, 500, 'Error generating introspect token')

            const structuredKey = `introspect:${token}`

            const insertResult = await cache.insertCache(
                structuredKey,
                structuredData,
                structuredData.expire_at - current,
                true
            )

            if (insertResult && token) {
                // 操作 Session 与 Introspect 的映射关系
                await cache.setAdd(`session:introspect_mapping:${sessionToken}`, token)

                return structuredReturn(true, 200, 'Introspect token generated successfully', token)
            }
        }

        return structuredReturn(false, 500, 'Too many collisions')
    } catch (err) {
        logger.error('service/introspect', 'Error generating introspect token', err)
        return structuredReturn(false, 500, 'Error generating introspect token')
    }
}

export const findIntrospectToken = async (token: string) => {
    logger.debug('service/introspect', 'Reading introspect token', { token: token.slice(0, 8) + '....' })

    try {
        const tokenData = await cache.readCache<IntrospectTokenData>(`introspect:${token}`)
        if (!tokenData) return structuredReturn(false, 404, 'Introspect token not found')

        const current = currentTimestamp()
        if (current > tokenData.expire_at) return structuredReturn(false, 410, 'Introspect token has expired')

        let need_rotate = false
        if (tokenData.expire_at - current < INTROSPECT_ROTATE_SECONDS) need_rotate = true

        return structuredReturn(true, 200, 'Introspect token read successfully', { ...tokenData, need_rotate })
    } catch (err) {
        logger.error('service/introspect', 'Error reading introspect token', err)
        return structuredReturn(false, 500, 'Error reading introspect token')
    }
}

export const rotateIntrospectToken = async (token: string) => {
    logger.debug('service/introspect', 'Rotating introspect token', { token: token.slice(0, 8) + '....' })

    try {
        const tokenDataResult = await findIntrospectToken(token)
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

        // Rotate when the remaining lifetime is below the configured rotation window
        if (current - tokenData.create_at > INTROSPECT_EXPIRE_SECONDS - INTROSPECT_ROTATE_SECONDS) {
            const updateTokenData = await cache.updateCache(
                `introspect:${token}`,
                { ...tokenData, is_rotate: true, rotated_at: current, expire_at: current + 5 * 60 },
                5 * 60
            )
            if (!updateTokenData) return structuredReturn(false, 500, 'Error rotating introspect token')
            const profileInfo = tokenData.profile
            const playerInfo = {
                uuid: profileInfo.profile_uuid,
                playerName: profileInfo.profile_name,
                isPrimary: tokenData.is_primary,
                scope: profileInfo.profile_scope
            }
            const generateNew = await generateIntrospectToken(
                playerInfo,
                tokenData.client_name,
                tokenData.session_token
            )
            if (!generateNew.status || !generateNew.data) {
                return structuredReturn(
                    false,
                    generateNew.code || 500,
                    generateNew.message || 'Error rotating introspect token'
                )
            }

            return structuredReturn(true, 200, 'Introspect token rotated successfully', generateNew.data)
        }
        return structuredReturn(false, 400, 'Token rotation conditions not met')
    } catch (err) {
        logger.error('service/introspect', 'Error rotating introspect token', err)
        return structuredReturn(false, 500, 'Error rotating introspect token')
    }
}

export const revokeIntrospectToken = async (token: string) => {
    logger.debug('service/introspect', 'Revoking introspect token', { token: token.slice(0, 8) + '....' })

    try {
        const deleteResult = await cache.removeCache(`introspect:${token}`)
        if (!deleteResult) {
            return structuredReturn(false, 404, 'Introspect token not found or already revoked')
        }
        return structuredReturn(true, 200, 'Introspect token revoked successfully')
    } catch (err) {
        logger.error('service/introspect', 'Error revoking introspect token', err)
        return structuredReturn(false, 500, 'Error revoking introspect token')
    }
}

/*
更新/迁移 Session 轮换后遗留的 Introspect Token 关系映射
    1. 读取旧 Session 关联的所有 Introspect Token
    2. 对每个 Introspect Token 检查其有效性，若仍在有效期内则更新其关联的 Session Token，并将其添加到新 Session 的映射关系中
    3. 删除旧 Session 的 Introspect Token 映射关系
    4. 返回迁移结果统计
*/
export const updateIntrospectMapping = async (oldToken: string, newToken: string) => {
    logger.debug('service/introspect', 'Updating introspect token mapping')
    try {
        const oldSessionMapping = await cache.setMembers(`session:introspect_mapping:${oldToken}`)
        if (!oldSessionMapping || oldSessionMapping.length === 0) {
            // 如果旧 Session 没有任何关联的 Introspect Token，直接返回成功即可，不应阻断轮换
            return structuredReturn(true, 200, 'No introspect tokens to migrate')
        }

        let migrated = 0
        for (const token of oldSessionMapping) {
            const readResult = await cache.readCache<IntrospectTokenData>(`introspect:${token}`)
            const expire = await cache.checkKeyExpire(`introspect:${token}`)

            // 仅迁移仍在有效期的 introspect token，防止将脏数据写入新映射
            if (!readResult || expire === null || expire <= 0) continue

            const updated = await cache.updateCache(
                `introspect:${token}`,
                { ...readResult, session_token: newToken },
                expire
            )
            if (updated) {
                await cache.setAdd(`session:introspect_mapping:${newToken}`, token)
                migrated++
            }
        }

        await cache.removeCache(`session:introspect_mapping:${oldToken}`)
        return structuredReturn(true, 200, 'Introspect token mapping updated successfully', {
            migrated,
            skipped: oldSessionMapping.length - migrated
        })
    } catch (err) {
        logger.error('service/introspect', 'Error updating introspect token mapping', err)
        return structuredReturn(false, 500, 'Error updating introspect token mapping')
    }
}
