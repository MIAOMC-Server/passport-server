import { PlayerRole, ProfileStatus, SubjectType, UserGlobalRole, UserStatus } from '@generated/prisma/enums'

export type ScopeRequiredData<T> = { _isRequiredData: true; requiredData: T }

export type SubjectPayload<Type extends SubjectType, Payload = unknown> = {
    _isSubjectPayload: true
    subjectType: Type
    requiredData: Payload
}

export interface AppScopes {
    passport: {
        identity: {
            none: ScopeRequiredData<null>

            basic: ScopeRequiredData<
                | SubjectPayload<
                      'user',
                      {
                          displayName: string
                          email?: string
                      }
                  >
                | SubjectPayload<
                      'profile',
                      {
                          player: {
                              uuid: string
                              name: string
                          }
                      }
                  >
            >

            full: ScopeRequiredData<
                | SubjectPayload<
                      'user',
                      {
                          status: UserStatus
                          displayName: string
                          role: UserGlobalRole
                          username: string
                          email: string
                          profiles: {
                              status: ProfileStatus
                              isPrimary: boolean
                              player: {
                                  uuid: string
                                  name: string
                                  role: PlayerRole
                              }
                          }[]
                      }
                  >
                | SubjectPayload<
                      'profile',
                      {
                          status: ProfileStatus
                          isPrimary: boolean
                          player: {
                              uuid: string
                              name: string
                              role: PlayerRole
                          }
                      }
                  >
            >

            // require 接口的敏感扩展 scope
            email: ScopeRequiredData<{ email: string }>
            real_id: ScopeRequiredData<{ realId: string }>
        }
    }
}

// ── 1. 递归提取所有 Scope，末尾为 SubjectPayload 时自动追加 :user / :profile ──
type ResolveScopeNames<R, Prefix extends string> =
    R extends SubjectPayload<infer SubType> ? Prefix | `${Prefix}:${SubType}` : Prefix

export type ExtractScopes<T, Prefix extends string = ''> =
    T extends ScopeRequiredData<infer R>
        ? ResolveScopeNames<R, Prefix>
        : {
              [K in keyof T & string]: ExtractScopes<T[K], Prefix extends '' ? K : `${Prefix}:${K}`>
          }[keyof T & string]

export type AppScope = ExtractScopes<AppScopes>

// ── 2. 核心推导：末尾带 SubjectType 则解包对应 Payload，否则返回原数据 ──
type ResolveScopePayload<TScope extends string, TObj> = TScope extends `${infer Key}:${infer Rest}`
    ? Key extends keyof TObj
        ? ResolveScopePayload<Rest, TObj[Key]>
        : never
    : TScope extends keyof TObj
      ? TObj[TScope] extends ScopeRequiredData<infer R>
          ? R
          : never
      : TObj extends ScopeRequiredData<infer R>
        ? TScope extends SubjectType
            ? Extract<R, SubjectPayload<TScope>>['requiredData']
            : never
        : never

export type ScopeRequired<TScope extends AppScope> = ResolveScopePayload<TScope, AppScopes>

// Identity Data 类型，用于约束收窄
export type RequiredIdentityDataShape<TSubject extends SubjectType = SubjectType> =
    ScopeRequired<`passport:identity:${'basic' | 'full'}:${TSubject}`> | null
