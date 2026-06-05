import { processSessionGeneration } from '@processor/session.processor'
import { AuditService } from '@service/audit.service'
import { infoClient } from '@service/infoclient.service'
import { isPlayerAbleToBind } from '@service/player.service'
import { findProfileByPlayerUUID } from '@service/profile.service'
import { generateBindToken } from '@service/token.service'
import { VerifierActions } from '@service/verifier.service'
import { verifierDecryptor } from '@service/verifier.service'
import { structuredReturn } from '@util/common.util'
import { appConfig } from '@util/getConfig.util'
import { logger } from '@util/logger.util'
import crypto from 'crypto'

const appSalt = appConfig('VERIFIER_SALT', 'string')

interface VerifierDataPayload {
    token_uuid: string
    player_name: string
    player_uuid: string
    action: string
    expire_at: number | string
    [key: string]: unknown
}

export const processVerifierVerifyData = async (rawBase64: string, hash: string) => {
    logger.debug('service/verifier', 'Processing verifier data')
    try {
        // 第一步: 尝试解密数据
        logger.debug('service/verifier', 'Attempting to decrypt verifier data', { rawBase64 })
        const decryptedData = await verifierDecryptor.Decryptor(rawBase64)
        if (!decryptedData.status || !decryptedData.data)
            return structuredReturn(false, 400, decryptedData.message || 'Error decrypting verifier data')

        // 第二步：校验数据完整性
        logger.debug('service/verifier', 'Decryption successful, validating decrypted data structure', {
            decryptedData
        })
        if (!decryptedData.data || !decryptedData.data.plainBase64 || !decryptedData.data.plainJSON)
            return structuredReturn(false, 400, 'No decrypted data found')

        const plainObj = decryptedData.data.plainJSON as VerifierDataPayload
        const plainRaw = decryptedData.data.plainBase64

        const keysShouldExist = ['token_uuid', 'player_name', 'player_uuid', 'action', 'expire_at']

        for (const key of keysShouldExist) {
            if (!plainObj[key]) {
                return structuredReturn(false, 400, `Missing necessary field: ${key}`)
            }
        }

        // 第三步：校验数据有效期
        logger.debug('service/verifier', 'Validating verifier data expiration', { expire_at: plainObj.expire_at })
        const currentMillis = Date.now()
        const expireAt = Number(plainObj.expire_at)

        if (Number.isNaN(expireAt)) return structuredReturn(false, 400, 'Invalid expire_at value')

        // 如果 expire_at 小于 1e12，说明是秒级时间戳，转换为毫秒
        const expireAtMillis = expireAt < 1e12 ? expireAt * 1000 : expireAt

        if (currentMillis > expireAtMillis) return structuredReturn(false, 400, 'Verifier data has expired')

        // 第四步：校验数据哈希值
        logger.debug('service/verifier', 'Validating verifier data hash', {
            plainRaw,
            token_uuid: plainObj.token_uuid,
            appSalt
        })
        const verifierTokenResult = await infoClient.getVerifierToken(plainObj.token_uuid)
        if (!verifierTokenResult.status || !verifierTokenResult.data)
            return structuredReturn(false, 400, 'Invalid verifier token')

        const verifierToken = verifierTokenResult.data.token as string

        const structuredData = plainRaw + verifierToken + appSalt
        const calculatedHash = crypto.createHash('sha256').update(structuredData).digest('hex')

        const calcHashBuffer = Buffer.from(calculatedHash, 'hex')
        const providedHashBuffer = Buffer.from(hash, 'hex')

        if (calcHashBuffer.length !== providedHashBuffer.length)
            return structuredReturn(false, 400, 'Verifier data integrity check failed: Hash mismatch')

        const isHashMatch = crypto.timingSafeEqual(calcHashBuffer, providedHashBuffer)

        if (!isHashMatch) {
            logger.debug('service/verifier', `Hash mismatch: calculated ${calculatedHash}, provided ${hash}`, {
                structuredData
            })
            return structuredReturn(false, 400, 'Verifier data integrity check failed: Hash mismatch')
        }

        // 第五步：计算下一步动作并分发处理
        logger.debug('service/verifier', 'Hash validation successful, determining next action for verifier data', {
            action: plainObj.action,
            player_uuid: plainObj.player_uuid
        })

        // 验证 action 是否为合法枚举值
        const validActions = Object.values(VerifierActions)
        if (!validActions.includes(plainObj.action as VerifierActions)) {
            return structuredReturn(false, 400, `Invalid verifier action: ${plainObj.action}`)
        }

        let nextAction: VerifierActions = plainObj.action as VerifierActions

        // 检查玩家绑定状态（不管是什么动作，未绑定账号一律强制要求先绑定）
        const isPlayerBoundResult = await isPlayerAbleToBind(plainObj.player_uuid)
        if (!isPlayerBoundResult.status) {
            return structuredReturn(false, 500, 'Error checking player binding status')
        }

        // 玩家是否存在
        const isPlayerExist = isPlayerBoundResult.data?.isExist
        // 玩家是否未绑定（可以绑定）
        const isPlayerAbleToBindValue = isPlayerBoundResult.data?.ableToBind
        // 是否进入绑定流程
        // 表现为：玩家不存在 或 玩家存在但没有绑定
        const needBind = !isPlayerExist || isPlayerAbleToBindValue

        if (needBind) {
            nextAction = VerifierActions.BindPlayer
        }

        // ============================================
        // 场景 A: 玩家未绑定 -> 需要走绑定流程 (BindPlayer)
        // ============================================
        if (nextAction === VerifierActions.BindPlayer) {
            const bindTokenResult = await generateBindToken(plainObj.player_uuid, plainObj.player_name)
            if (!bindTokenResult.status || !bindTokenResult.data) {
                return structuredReturn(false, 500, 'Error generating bind token for player')
            }

            return structuredReturn(true, 200, 'Verifier data processed successfully', {
                next: nextAction,
                payload: {
                    ...plainObj,
                    bind_token: bindTokenResult.data
                }
            })
        }

        // ============================================
        // 场景 B: 玩家已绑定且动作为登录 -> 免密登入 (Login)
        // ============================================
        if (nextAction === VerifierActions.Login) {
            const findProfileResult = await findProfileByPlayerUUID(plainObj.player_uuid)
            if (!findProfileResult.status || !findProfileResult.data?.profile?.id) {
                return structuredReturn(
                    false,
                    findProfileResult.code || 500,
                    findProfileResult.message || 'Error retrieving player data'
                )
            }

            const sessionGenerateResult = await processSessionGeneration('profileId', findProfileResult.data.profile.id)

            if (!sessionGenerateResult.status || !sessionGenerateResult.data)
                return structuredReturn(
                    false,
                    sessionGenerateResult.code || 500,
                    sessionGenerateResult.message || 'Error generating session for player'
                )

            AuditService.recordAudit({
                action: 'user.verifier.login.success',
                details: { playerUUID: plainObj.player_uuid, profileId: findProfileResult.data.profile.id },
                userId: findProfileResult.data.profile.userId,
                profileId: findProfileResult.data.profile.id
            })

            return structuredReturn(true, 200, 'Verifier data processed successfully', {
                next: nextAction,
                payload: {
                    ...plainObj, // 把原始数据带上（前端可能需要显示玩家名字），并附加 session
                    session: sessionGenerateResult.data.token
                }
            })
        }

        // ============================================
        // 场景 C: 其他动作 (例如 ResetPassword 等)
        // ============================================
        return structuredReturn(true, 200, 'Verifier data processed successfully', {
            next: nextAction,
            payload: {
                ...plainObj
            }
        })
    } catch (err) {
        logger.error('service/verifier', 'Error processing verifier data', err)
        return structuredReturn(false, 500, 'Error processing verifier data')
    }
}
