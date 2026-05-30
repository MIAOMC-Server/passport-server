import { Player, Profile } from '@generated/prisma/browser'
import { User } from '@generated/prisma/client'

interface AppScope {
    passport: {
        user: {
            full: string
            basic: string
        }
        profile: {
            full: string
            basic: string
        }
        full: string
    }
}

type NestedKeyOf<T, Prefix extends string = ''> = T extends string
    ? Prefix
    : { [K in keyof T & string]: NestedKeyOf<T[K], Prefix extends '' ? K : `${Prefix}:${K}`> }[keyof T & string]

export type AppScopes = NestedKeyOf<AppScope>

type UserScopeData = Pick<User, 'id' | 'email' | 'username' | 'createdAt' | 'updatedAt' | 'globalRole' | 'status'>
type ProfileScopeData = Pick<Profile, 'id' | 'isPrimary' | 'status' | 'createdAt' | 'playerId'> &
    Pick<Player, 'id' | 'playerName' | 'role' | 'uuid' | 'createdAt'>

interface FullScopeData {
    user: Partial<UserScopeData>
    profile: Partial<ProfileScopeData>
}

// 基础字段定义
const USER_BASIC_FIELDS: (keyof UserScopeData)[] = ['id', 'username', 'globalRole']
const USER_FULL_FIELDS: (keyof UserScopeData)[] = [
    'id',
    'email',
    'username',
    'createdAt',
    'updatedAt',
    'globalRole',
    'status'
]

const PROFILE_BASIC_FIELDS: (keyof ProfileScopeData)[] = ['id', 'playerName', 'uuid']
const PROFILE_FULL_FIELDS: (keyof ProfileScopeData)[] = [
    'id',
    'isPrimary',
    'status',
    'createdAt',
    'playerId',
    'playerName',
    'role',
    'uuid'
]

const pickFields = <T extends object>(obj: Partial<T>, keys: (keyof T)[]) =>
    keys.reduce<Record<string, boolean | string | number | null>>((acc, key) => {
        const value = obj[key]
        if (value !== undefined) acc[key as string] = value as boolean | string | number | null
        return acc
    }, {})

export const buildScopeData = (data: FullScopeData) => data

export const resolveScopeData = (scope: AppScopes[], data: FullScopeData) => {
    const resolvedData: Record<string, boolean | string | number | null> = {}

    const hasFull = scope.includes('passport:full')
    const hasUserFull = hasFull || scope.includes('passport:user:full')
    const hasUserBasic = hasUserFull || scope.includes('passport:user:basic')
    const hasProfileFull = hasFull || scope.includes('passport:profile:full')
    const hasProfileBasic = hasProfileFull || scope.includes('passport:profile:basic')

    if (hasUserFull) Object.assign(resolvedData, prefixKeys('user', pickFields(data.user, USER_FULL_FIELDS)))
    else if (hasUserBasic) Object.assign(resolvedData, prefixKeys('user', pickFields(data.user, USER_BASIC_FIELDS)))

    if (hasProfileFull)
        Object.assign(resolvedData, prefixKeys('profile', pickFields(data.profile, PROFILE_FULL_FIELDS)))
    else if (hasProfileBasic)
        Object.assign(resolvedData, prefixKeys('profile', pickFields(data.profile, PROFILE_BASIC_FIELDS)))

    return resolvedData
}

function prefixKeys(prefix: string, obj: Record<string, boolean | string | number | null>) {
    return Object.fromEntries(Object.entries(obj).map(([k, v]) => [`${prefix}.${k}`, v]))
}
