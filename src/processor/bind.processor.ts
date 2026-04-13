import { User } from '@generated/prisma/browser'
import { processUserRegister } from '@processor/auth.processor'
import { processPlayerCreateWithExisting, processPlayerCreateWithSession } from '@processor/player.processor'
import { runInTransaction } from '@repo/index.repo'
import { PlayerBind } from '@schema/bind.schema'
import { AuditService } from '@service/audit.service'
import { createPlayerWithUser } from '@service/player.service'
import { generateSession, SessionData } from '@service/session.service'
import { verifyBindToken } from '@service/token.service'
import { structuredReturn } from '@util/common.util'
import { logger } from '@util/logger.util'

export const processPlayerBind = async (payload: PlayerBind, bindToken: string, sessionData?: SessionData) => {
    const { type, player, args } = payload
    logger.debug('processor/bind', 'Processing player bind', { type, playerUUID: player.uuid, bindToken, args })
    try {
        // 第一步：验证绑定令牌
        const verifiedTokenResult = await verifyBindToken(bindToken, player.uuid, player.name)
        if (!verifiedTokenResult.status) {
            await AuditService.recordAudit({
                action: 'bind_player_failed',
                details: {
                    type,
                    playerUUID: player.uuid,
                    playerName: player.name,
                    reason: verifiedTokenResult.message || 'invalid_bind_token'
                },
                userId: sessionData?.user_id,
                playerId: player.uuid
            })
            return structuredReturn(false, verifiedTokenResult.code, verifiedTokenResult.message)
        }

        // 第二步：根据绑定类型处理
        if (type === 'new') {
            const processResult = await processNewUserBind(args.email, args.password, args.OTP, {
                playerUUID: player.uuid,
                playerName: player.name
            })

            if (!processResult.status) {
                await AuditService.recordAudit({
                    action: 'player_bind_new_failed',
                    details: {
                        type,
                        playerUUID: player.uuid,
                        playerName: player.name,
                        reason: processResult.message || 'player_bind_new_failed'
                    },
                    playerId: player.uuid
                })
                return structuredReturn(false, processResult.code, processResult.message)
            }

            if (!args.OTP) {
                return processResult
            }

            if (!processResult.data && !processResult.status) {
                return structuredReturn(false, 500, 'Internal error: missing data')
            }

            const data = processResult.data as {
                user: Omit<User, 'password'>
                player: { uuid: string; playerName: string }
                sessionToken: string
            }

            const slimmedData = {
                user: {
                    uid: data.user.id,
                    username: data.user.username
                },
                player: {
                    player_uuid: data.player.uuid,
                    player_name: data.player.playerName
                },
                sessionToken: data.sessionToken
            }
            await AuditService.recordAudit({
                action: 'player_bind_new_success',
                details: {
                    type,
                    playerUUID: player.uuid,
                    playerName: player.name,
                    uid: data.user.id
                },
                userId: data.user.id,
                playerId: player.uuid
            })
            return structuredReturn(processResult.status, processResult.code, processResult.message, slimmedData)
        }

        if (type === 'existing') {
            if (sessionData) {
                const processResult = await processPlayerCreateWithSession(sessionData, {
                    playerUUID: player.uuid,
                    playerName: player.name
                })

                const slimmedData = {
                    user: {
                        uid: sessionData.user_id,
                        username: sessionData.username
                    },
                    player: {
                        player_uuid: player.uuid,
                        player_name: player.name
                    }
                }

                if (processResult.status) {
                    await AuditService.recordAudit({
                        action: 'player_bind_existing_success',
                        details: { type, playerUUID: player.uuid, playerName: player.name },
                        userId: sessionData.user_id,
                        playerId: player.uuid
                    })
                } else {
                    await AuditService.recordAudit({
                        action: 'player_bind_existing_failed',
                        details: {
                            type,
                            playerUUID: player.uuid,
                            playerName: player.name,
                            reason: processResult.message || 'player_bind_existing_failed'
                        },
                        userId: sessionData.user_id,
                        playerId: player.uuid
                    })
                }

                return structuredReturn(processResult.status, processResult.code, processResult.message, slimmedData)
            }

            const existingResult = await processPlayerCreateWithExisting(
                { identifier: args.identifier, password: args.password },
                { playerUUID: player.uuid, playerName: player.name }
            )

            if (existingResult.status) {
                const existingUserId =
                    existingResult.data && typeof existingResult.data === 'object' && 'userId' in existingResult.data
                        ? (existingResult.data.userId as string)
                        : undefined
                await AuditService.recordAudit({
                    action: 'player_bind_existing_success',
                    details: { type, playerUUID: player.uuid, playerName: player.name },
                    userId: existingUserId,
                    playerId: player.uuid
                })
            } else {
                await AuditService.recordAudit({
                    action: 'player_bind_existing_failed',
                    details: {
                        type,
                        playerUUID: player.uuid,
                        playerName: player.name,
                        reason: existingResult.message || 'player_bind_existing_failed'
                    },
                    playerId: player.uuid
                })
            }

            return existingResult
        }

        await AuditService.recordAudit({
            action: 'bind_player_failed',
            details: { type, reason: 'invalid_bind_type' },
            userId: sessionData?.user_id
        })
        return structuredReturn(false, 400, 'Invalid bind type')
    } catch (error) {
        logger.error('processor/bind', 'Error processing player bind', error)
        await AuditService.recordAudit({
            action: 'bind_player_failed',
            details: {
                type,
                playerUUID: player.uuid,
                playerName: player.name,
                reason: (error as Error).message || 'error_processing_player_bind'
            },
            userId: sessionData?.user_id,
            playerId: player.uuid
        })
        return structuredReturn(false, 500, 'Error processing player bind')
    }
}

export const processNewUserBind = async (
    email: string,
    password: string,
    OTP: string | undefined,
    { playerUUID, playerName }: { playerUUID: string; playerName: string }
) => {
    logger.debug('processor/bind', 'Processing new user bind', { email, playerUUID })

    // 使用 runInTransaction 开启一个事务上下文
    // 在这个闭包内的任何 Service/Repo 调用，都会自动共享同一个数据库事务
    return await runInTransaction(async () => {
        try {
            // 1. 先尝试注册用户
            let registerResult

            if (!OTP) {
                // 如果没有OTP，这只是个预检或发送验证码请求，可能不需要事务，但放在这里也无妨
                registerResult = await processUserRegister({ email, password })
                if (!registerResult.status) return { ...registerResult, data: {} } // 直接返回，不抛错则不会回滚，但既然没写库也无所谓
                return structuredReturn(
                    true,
                    200,
                    'User registered successfully, please verify your email before binding'
                )
            }

            // 带 OTP 的注册，这是真正的写操作
            registerResult = await processUserRegister({ email, password }, OTP)
            if (!registerResult.status || !registerResult.data) {
                // 抛出错误以确保存储过程回滚（如果 processUserRegister 内部做了部分写入）
                throw new Error(registerResult.message)
            }

            const userData = registerResult.data

            // 2. 用户注册成功后，立即尝试创建玩家并绑定
            // 如果这一步失败抛错，上面的 processUserRegister 写入的 User 也会被自动撤销！
            const createPlayerResult = await createPlayerWithUser(playerUUID, playerName, userData.id, true)

            if (!createPlayerResult.status || !createPlayerResult.data) {
                logger.warn(
                    'processor/bind',
                    'Failed to create player after user reg, rolling back',
                    createPlayerResult
                )
                // 主动抛出异常，触发 Prisma 事务回滚
                throw new Error(createPlayerResult.message || 'Failed to link player to new user')
            }

            // 3. 全部成功 生成 sessionToken
            const sessionResult = await generateSession(userData.id, true)
            if (!sessionResult.status || !sessionResult.data) {
                logger.warn('processor/bind', 'Failed to generate session after user reg, rolling back', sessionResult)
                throw new Error(sessionResult.message || 'Failed to generate session for new user')
            }

            // 4. 返回结果
            return structuredReturn(true, 200, 'User bound successfully', {
                sessionToken: sessionResult.data.sessionToken,
                user: registerResult.data,
                player: createPlayerResult.data
            })
        } catch (error) {
            // 捕获到 throw new Error 后，事务已经自动回滚了
            // 这里我们只需要优雅地返回错误信息给前端
            const e = error as Error
            logger.error('processor/bind', 'Transaction aborted inside processNewUserBind', e)
            return structuredReturn(false, 500, 'Error processing new user bind (Transaction Rolled Back)')
        }
    })
}
