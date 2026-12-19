import { createHmac, randomBytes, randomUUID } from 'node:crypto'

import { AppStatus, PlayerRole, ProfileStatus, SubjectType, UserGlobalRole, UserStatus } from '@generated/prisma/enums'
import { createSession } from '@service/session.service'
import { argon2 } from '@util/argon2.util'
import { currentTimestamp } from '@util/common.util'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'

import { buildApp } from '../../bootstrap'
import { mailOutbox, memoryCache, memoryDb, resetOfflineEnv } from './offlineEnv'

export interface SeedUserOptions {
    id?: string
    email?: string
    username?: string
    displayName?: string
    password?: string
    status?: UserStatus
    statusReason?: string | null
    globalRole?: UserGlobalRole
}

export interface SeedProfileOptions {
    userId: string
    profileId?: string
    playerId?: string
    playerUuid?: string
    playerName?: string
    playerRole?: PlayerRole
    isPrimary?: boolean
    status?: ProfileStatus
    statusReason?: string | null
}

export interface SeedAppOptions {
    id?: string
    secret?: string
    name?: string
    description?: string | null
    subjectType?: SubjectType
    callbackUrls?: string[]
    scopes?: string[]
    pairwise?: boolean
    status?: AppStatus
    isInternal?: boolean
    createdByUserId?: string | null
}

export interface SignedAppHeadersOptions {
    nonce?: string
    expiredAt?: number
    signatureOverride?: string
}

/**
 * 离线黑盒测试脚手架：
 * - 不 mock 任何 controller / processor / service / hook / repo
 * - 只预置真实格式的凭据与数据，直接通过 `app.inject()` 验证最终 HTTP 响应
 */
export const createTestHarness = async () => {
    const app: FastifyInstance = await buildApp({ enableRateLimit: false })
    await app.ready()

    const seedUser = async (opts: SeedUserOptions = {}) => {
        const suffix = randomBytes(4).toString('hex')
        const rawPassword = opts.password ?? 'TestPass123!'
        const passwordHash = await argon2.hash(rawPassword)
        const username = opts.username ?? `user_${suffix}`
        const email = (opts.email ?? `${username}@example.com`).toLowerCase()

        const user = await memoryDb.user.create({
            data: {
                ...(opts.id ? { id: opts.id } : {}),
                email,
                username,
                displayName: opts.displayName ?? username,
                password: passwordHash,
                status: opts.status ?? UserStatus.active,
                statusReason: opts.statusReason ?? null,
                globalRole: opts.globalRole ?? UserGlobalRole.member
            }
        })

        return {
            id: user.id,
            email: user.email,
            username: user.username,
            displayName: user.displayName,
            password: rawPassword,
            status: user.status,
            globalRole: user.globalRole
        }
    }

    const seedProfile = async (opts: SeedProfileOptions) => {
        const suffix = randomBytes(4).toString('hex')
        const playerUuid = opts.playerUuid ?? randomUUID()
        const playerName = opts.playerName ?? `Player_${suffix}`

        const player = await memoryDb.player.create({
            data: {
                ...(opts.playerId ? { id: opts.playerId } : {}),
                uuid: playerUuid,
                playerName,
                role: opts.playerRole ?? PlayerRole.member
            }
        })

        const profile = await memoryDb.profile.create({
            data: {
                ...(opts.profileId ? { id: opts.profileId } : {}),
                userId: opts.userId,
                playerId: player.id,
                isPrimary: opts.isPrimary ?? true,
                status: opts.status ?? ProfileStatus.active,
                statusReason: opts.statusReason ?? null
            }
        })

        return {
            profileId: profile.id,
            playerId: player.id,
            playerUuid: player.uuid,
            playerName: player.playerName,
            isPrimary: profile.isPrimary,
            status: profile.status
        }
    }

    const seedApp = async (opts: SeedAppOptions = {}) => {
        const suffix = randomBytes(4).toString('hex')
        const secret = opts.secret ?? `secret_${randomBytes(16).toString('hex')}`

        const appRow = await memoryDb.app.create({
            data: {
                ...(opts.id ? { id: opts.id } : {}),
                secret,
                name: opts.name ?? `TestApp_${suffix}`,
                description: opts.description ?? 'Test OAuth App',
                subjectType: opts.subjectType ?? SubjectType.user,
                callbackUrls: opts.callbackUrls ?? ['https://client.example.com/callback'],
                scopes: opts.scopes ?? ['passport:identity:basic', 'passport:identity:email'],
                pairwise: opts.pairwise ?? true,
                status: opts.status ?? AppStatus.active,
                isInternal: opts.isInternal ?? false,
                createdByUserId: opts.createdByUserId ?? null
            }
        })

        return {
            id: appRow.id,
            secret: appRow.secret,
            name: appRow.name,
            subjectType: appRow.subjectType,
            callbackUrls: appRow.callbackUrls,
            scopes: appRow.scopes,
            pairwise: appRow.pairwise,
            status: appRow.status
        }
    }

    const seedAuthorization = async (subjectType: SubjectType, subjectId: string, appId: string) => {
        if (subjectType === SubjectType.user) {
            return memoryDb.userAuthorizedApp.create({
                data: { userId: subjectId, appId }
            })
        }
        return memoryDb.profileAuthorizedApp.create({
            data: { profileId: subjectId, appId }
        })
    }

    /**
     * 通过真实的 `createSession` 签发一条有效会话，并返回可直接放在请求头里的已签名 Cookie。
     */
    const issueSessionCookie = async (
        userId: string,
        opts: { isPrimary?: boolean; profileId?: string } = {}
    ): Promise<{ token: string; cookieHeader: string }> => {
        const sessionRes = await createSession('id', userId, opts.isPrimary ?? true, opts.profileId)
        if (!sessionRes.status || !sessionRes.data) {
            throw new Error(`Failed to issue test session: ${sessionRes.message}`)
        }
        const signed = app.signCookie(sessionRes.data.token)
        return {
            token: sessionRes.data.token,
            cookieHeader: `passport-session=${encodeURIComponent(signed)}`
        }
    }

    /**
     * 构造真实的 App HMAC-SHA256 鉴权请求头（用于服务端对服务端 OAuth / Introspect 接口）。
     */
    const signAppHeaders = (
        appCred: { id: string; secret: string },
        body?: string | object,
        opts: SignedAppHeadersOptions = {}
    ): { rawBody: string; headers: Record<string, string> } => {
        const rawBody = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)
        const nonce = opts.nonce ?? randomBytes(12).toString('hex')
        const expiredAt = opts.expiredAt ?? currentTimestamp() + 300
        const payloadToSign = `${appCred.id}:${nonce}:${expiredAt}:${rawBody}`
        const signature =
            opts.signatureOverride ?? createHmac('sha256', appCred.secret).update(payloadToSign).digest('hex')

        return {
            rawBody,
            headers: {
                'content-type': 'application/json',
                'x-miaomc-app-id': appCred.id,
                'x-miaomc-app-nonce': nonce,
                'x-miaomc-signature-expired-at': String(expiredAt),
                'x-miaomc-signature': signature
            }
        }
    }

    /**
     * 从内存发件箱提取最新一封验证邮件中的真实 OTP 验证码。
     */
    const getLatestOtp = (email: string): string => {
        const normalized = email.toLowerCase()
        const mail = [...mailOutbox].reverse().find((m) => m.to.toLowerCase() === normalized)
        if (!mail?.html) {
            throw new Error(`No verification email found in outbox for ${email}`)
        }
        const match = mail.html.match(/letter-spacing:\s*8px[^>]*>([A-Za-z0-9]+)<\/div>/)
        if (!match) {
            throw new Error(`Failed to extract OTP from email HTML for ${email}`)
        }
        return match[1]
    }

    /**
     * 从 Fastify inject 响应中提取指定 Cookie，可直接拼进下一次请求的 `headers.cookie`。
     */
    const extractCookieHeader = (res: LightMyRequestResponse, name: string = 'passport-session'): string | null => {
        const found = res.cookies.find((c) => c.name === name && c.value)
        if (!found) return null
        return `${found.name}=${encodeURIComponent(found.value)}`
    }

    return {
        app,
        db: memoryDb,
        cache: memoryCache,
        outbox: mailOutbox,
        seedUser,
        seedProfile,
        seedApp,
        seedAuthorization,
        issueSessionCookie,
        signAppHeaders,
        getLatestOtp,
        extractCookieHeader,
        reset: resetOfflineEnv,
        close: () => app.close()
    }
}

export type TestHarness = Awaited<ReturnType<typeof createTestHarness>>
