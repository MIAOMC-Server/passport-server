import { processUserRegister } from '@processor/auth.processor'
import { runInTransaction } from '@repo/index.repo'
import { BindPlayerRequest } from '@schema/bind.schema'
import { AuditService } from '@service/audit.service'
import { verifyPasswd } from '@service/auth.service'
import { createPlayer, isPlayerAbleToBind } from '@service/player.service'
import { createProfile, findProfileListByUser } from '@service/profile.service'
import { BindTokenData } from '@service/token.service'
import { findUser } from '@service/user.service'
import { isEmail, structuredReturn } from '@util/common.util'
import { serviceErrorHandler } from '@util/errorHandler'
import { logger } from '@util/logger.util'

// TODO：后续实现 传入 sessionData 来直接完成绑定流程，无需前端再次请求登录接口
export const processProfileBind = async (payload: BindPlayerRequest, bindContext: BindTokenData) => {
    const { type, player, args } = payload
    logger.debug('processor/bind', 'Processing profile bind', { type, player, args, bindContext })

    if (!type || !player || !args) return structuredReturn(false, 400, 'Missing necessary fields in bind payload')

    try {
        // 如果 bindContext 中的 playerUUID 或 playerName 与 payload 中的 player 不匹配，则返回错误
        if (bindContext.playerUUID !== player.uuid || bindContext.playerName !== player.name) {
            return structuredReturn(false, 400, 'Bind token does not match the provided player information')
        }

        // 1. 先检查 Player 是否可被绑定
        const playerResult = await isPlayerAbleToBind(player.uuid)

        if (!playerResult.status || !playerResult.data)
            return structuredReturn(false, 500, playerResult.message || 'Error checking if player is able to bind')

        const checkResult = playerResult.data

        if (checkResult.isExist && !checkResult.ableToBind)
            return structuredReturn(false, 400, 'Player is already bound and cannot be bound again')

        const needCreatePlayer = !checkResult.isExist

        // Type 为 new 时，走注册+绑定流程
        if (type === 'new') {
            const usrCxt = {
                email: args.email,
                password: args.password,
                OTP: args.OTP
            }
            return await processNewUserBind(usrCxt, {
                uuid: player.uuid,
                name: player.name,
                needCreate: needCreatePlayer
            })
        }

        // Type 为 existing 时，走绑定流程，上面的 Player 绑定检查依旧有效，不是冗余操作
        if (type === 'existing') {
            const usrCxt = {
                identifier: args.identifier,
                password: args.password
            }
            return await processExistingUserBind(usrCxt, {
                uuid: player.uuid,
                name: player.name,
                needCreate: needCreatePlayer
            })
        }

        return structuredReturn(false, 400, 'Invalid bind type specified')
    } catch (error) {
        return serviceErrorHandler(error, 'processor/bind', 'Error processing profile bind')
    }
}

// TODO：后续实现 传入 sessionData 完成绑定流程，若没有 sessionData 走正常流程，完成后创建 sessionData 返回给前端
export const processExistingUserBind = async (
    usrCxt: { identifier: string; password: string },
    playerCxt: { uuid: string; name: string; needCreate: boolean }
) => {
    logger.debug('processor/bind', 'Processing existing user bind', { usrCxt, playerCxt })

    try {
        const { identifier, password } = usrCxt
        const { uuid, name, needCreate } = playerCxt

        const identifierType = isEmail(identifier).status ? 'email' : 'username'
        const checkPasswd = await verifyPasswd(identifierType, identifier, password)
        if (!checkPasswd.status || !checkPasswd.data)
            return structuredReturn(
                false,
                checkPasswd.code || 500,
                checkPasswd.message || 'Invalid identifier or password'
            )

        if (!checkPasswd.data.compare) return structuredReturn(false, 400, 'Invalid identifier or password')

        // 获取用户信息
        const readUserResult = await findUser(identifierType, identifier)

        if (!readUserResult.status || !readUserResult.data)
            return structuredReturn(
                false,
                readUserResult.code || 500,
                readUserResult.message || 'Error finding user with provided identifier'
            )

        // 用 let 再次声明，避免作用域的问题
        let userData = readUserResult.data
        let usePrimaryProfile = false

        // 如果用户没有 Profile，需要创建新的 Primary Profile 而非 non-primary Profile
        const findProfileResult = await findProfileListByUser(userData.id)
        if (!findProfileResult.status || !findProfileResult.data)
            return structuredReturn(
                false,
                findProfileResult.code || 500,
                findProfileResult.message || 'Error finding user profiles'
            )
        const usrPrimaryProfile = findProfileResult.data.filter((profile) => profile.isPrimary)

        if (findProfileResult.data.length === 0) usePrimaryProfile = true

        if (usrPrimaryProfile.length > 1) {
            AuditService.recordAudit({
                action: 'system.process.error',
                details: {
                    type: 'dataInconsistency',
                    errorMessage: `User ${userData.id} has multiple primary profiles during bind process`,
                    scope: 'processor/bind.processExistingUserBind'
                },
                userId: userData.id
            })

            return structuredReturn(
                false,
                500,
                'User has multiple primary profiles, cannot determine which one to bind to'
            )
        }

        if (usrPrimaryProfile.length === 1) usePrimaryProfile = false

        // 开 transaction 处理绑定流程
        const txResult = await runInTransaction(async () => {
            // 如果需要创建 Player
            if (needCreate) {
                const createPlayerResult = await createPlayer(uuid, name)
                if (!createPlayerResult.status)
                    throw new Error(createPlayerResult.message || 'Error creating player profile during bind')
            }

            // 创建 Profile 然后绑定到 User 上
            const createProfileResult = await createProfile(userData.id, uuid, usePrimaryProfile)
            if (!createProfileResult.status || !createProfileResult.data)
                throw new Error(createProfileResult.message || 'Error creating player profile during bind')

            return structuredReturn(true, 200, 'Player bind completed successfully', {
                user: userData,
                profile: createProfileResult.data
            })
        })

        // 在事务提交后再记录绑定成功审计
        AuditService.recordAudit({
            action: 'system.user.profile.player.bind.success',
            details: { profileId: txResult.data!.profile.id, playerId: uuid },
            userId: userData.id,
            profileId: txResult.data!.profile.id
        })

        return txResult
    } catch (error) {
        AuditService.recordAudit({
            action: 'system.user.profile.player.bind.failed',
            details: {
                profileId: 'unknown',
                playerId: playerCxt.uuid,
                errorReason: error instanceof Error ? error.message : 'Unknown error'
            }
        })
        return serviceErrorHandler(error, 'processor/bind', 'Error processing existing user bind')
    }
}

export const processNewUserBind = async (
    usrCxt: { email: string; password: string; OTP?: string },
    playerCxt: { uuid: string; name: string; needCreate: boolean }
) => {
    logger.debug('processor/bind', 'Processing new user bind', { usrCxt, playerCxt })

    try {
        if (!usrCxt.OTP) {
            // 如果没有 OTP 说明注册流程未初始化，因此此处直接初始化即可，无需在事务中重复检查 OTP
            const initialRegister = await processUserRegister(usrCxt, undefined)
            return initialRegister
        } else {
            const txResult = await runInTransaction(async () => {
                // 如果需要创建 Player
                if (playerCxt.needCreate) {
                    const createPlayerResult = await createPlayer(playerCxt.uuid, playerCxt.name)
                    if (!createPlayerResult.status)
                        throw new Error(createPlayerResult.message || 'Error creating player profile during bind')
                }

                // 继续完成用户注册流程，因为 Profile 需要依附在 User 上
                const createUserResult = await processUserRegister(usrCxt, usrCxt.OTP)
                if (!createUserResult.status)
                    throw new Error(createUserResult.message || 'Error processing user registration during bind')

                if (!createUserResult.data || !('user' in createUserResult.data))
                    throw new Error('User registration did not return expected data during bind')

                // 创建 Profile 并绑定 Player 然后 隶属于 User，因为是 第一个 Profile 所以默认设置为 primary
                const createProfileResult = await createProfile(createUserResult.data.user.id, playerCxt.uuid, true)

                if (!createProfileResult.status || !createProfileResult.data)
                    throw new Error(createProfileResult.message || 'Error creating player profile during bind')

                return structuredReturn(true, 200, 'User registration and player bind completed successfully', {
                    user: createUserResult.data.user,
                    session: createUserResult.data.session,
                    profile: createProfileResult.data
                })
            })

            // 在事务提交后再记录绑定成功审计
            AuditService.recordAudit({
                action: 'system.user.profile.player.bind.success',
                details: { profileId: txResult.data!.profile.id, playerId: playerCxt.uuid },
                userId: txResult.data!.user.id,
                profileId: txResult.data!.profile.id
            })

            return txResult
        }
    } catch (error) {
        if (usrCxt.OTP) {
            AuditService.recordAudit({
                action: 'system.user.profile.player.bind.failed',
                details: {
                    profileId: 'unknown',
                    playerId: playerCxt.uuid,
                    errorReason: error instanceof Error ? error.message : 'Unknown error'
                }
            })
        }
        return serviceErrorHandler(error, 'processor/bind', 'Error processing new user bind')
    }
}
