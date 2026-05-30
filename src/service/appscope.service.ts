import { Player, Profile } from '@generated/prisma/browser'
import { User } from '@generated/prisma/client'

// ── Scope 类型 ──

interface AppScope {
    passport: {
        user: { full: string; basic: string }
        profile: { full: string; basic: string }
        full: string
    }
}

type NestedKeyOf<T, Prefix extends string = ''> = T extends string
    ? Prefix
    : { [K in keyof T & string]: NestedKeyOf<T[K], Prefix extends '' ? K : `${Prefix}:${K}`> }[keyof T & string]

export type AppScopes = NestedKeyOf<AppScope>

// ── Scope 数据类型 ──

type UserScopeData = Pick<User, 'id' | 'email' | 'username' | 'createdAt' | 'updatedAt' | 'globalRole' | 'status'>
type ProfileScopeData = Pick<Profile, 'id' | 'isPrimary' | 'status' | 'createdAt' | 'playerId'>
type PlayerScopeData = Pick<Player, 'playerName' | 'role' | 'uuid'>

export interface FullScopeData {
    user: Partial<UserScopeData>
    profile: Partial<ProfileScopeData>
    player: Partial<PlayerScopeData>
}

// ── 工具函数 ──

function pick<T extends object, K extends keyof T>(obj: Partial<T>, keys: readonly K[]): Pick<T, K> {
    const result = {} as Pick<T, K>
    for (const key of keys) {
        if (obj[key] !== undefined) result[key] = obj[key] as T[K]
    }
    return result
}

// ── 字段定义（as const → 强类型推导） ──

const USER_BASIC = ['id', 'username', 'globalRole'] as const satisfies readonly (keyof UserScopeData)[]
const USER_FULL = [
    'id',
    'email',
    'username',
    'createdAt',
    'updatedAt',
    'globalRole',
    'status'
] as const satisfies readonly (keyof UserScopeData)[]

const PROFILE_BASIC = ['id'] as const satisfies readonly (keyof ProfileScopeData)[]
const PROFILE_FULL = [
    'id',
    'isPrimary',
    'status',
    'createdAt',
    'playerId'
] as const satisfies readonly (keyof ProfileScopeData)[]

const PLAYER_BASIC = ['playerName', 'uuid'] as const satisfies readonly (keyof PlayerScopeData)[]
const PLAYER_FULL = ['playerName', 'role', 'uuid'] as const satisfies readonly (keyof PlayerScopeData)[]

// ── 核心逻辑 ──

export const resolveScopeData = (scopes: AppScopes[], data: FullScopeData) => {
    const has = (s: AppScopes) => scopes.includes(s)
    const hasFull = has('passport:full')

    const result: {
        user?: Partial<UserScopeData>
        profile?: Partial<ProfileScopeData> & { player?: Partial<PlayerScopeData> }
    } = {}

    // user
    const userLevel = hasFull || has('passport:user:full') ? 'full' : has('passport:user:basic') ? 'basic' : null
    if (userLevel) result.user = pick(data.user, userLevel === 'full' ? USER_FULL : USER_BASIC)

    // profile + player
    const profileLevel =
        hasFull || has('passport:profile:full') ? 'full' : has('passport:profile:basic') ? 'basic' : null
    if (profileLevel) {
        result.profile = {
            ...pick(data.profile, profileLevel === 'full' ? PROFILE_FULL : PROFILE_BASIC),
            player: pick(data.player, profileLevel === 'full' ? PLAYER_FULL : PLAYER_BASIC)
        }
    }

    return result
}
