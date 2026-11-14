/*
审计日志相关类型定义

遵循：操作人 - 资源 - 子资源 - ... - 操作类型 - 操作结果? 的结构设计原则

如果不需要 Detail，必须直接使用空对象 {}，而不是省略不写，以保证类型的一致性和可预测性
所有 Detail 必须是 Detail<T> 结构，且必须包含 _PassportIsDetail: true 字段，以便类型系统正确识别和提取 Detail 中的 payload 类型
涉及 管理员 操作的审计日志必须包含 operatorId 字段，如果用户也能相同操作，则应该注意对其用户操作，例如 admin.user.account.delete 的操作，应该引用 user.account.delete 的 Detail 类型，并在 admin.user.account.delete 的 Detail 中增加 operatorId 字段
*/

import { RiskyLevel } from '@service/passportguard.service'

export type AuditValue = string | number | boolean | Date | null

type Detail<T> = { _passportIsDetail: true; payload: T }
export type RecordChange = Record<string, { former: AuditValue; current: AuditValue }>

interface CommonAuditActionTypes {
    user: {
        // OAuth 相关
        oauth: {
            app: {
                authorized: Detail<{ appId: string }>
                revokeAuthorize: Detail<{ appId: string }>
                revokeAllIntrospects: Detail<{ userId: string; revoked: { success: number; failed: number } }>
            }
        }

        // 账户相关
        account: {
            login: {
                success: Detail<{ userId: string }>
                failed: Detail<{ identifier: string; errorReason: string }>
            }
            logout: Detail<{ userId: string }>
            register: {
                success: Detail<{ userId: string }>
                failed: Detail<{ identifier: string; errorReason: string }>
            }
            delete: {
                success: Detail<{ userId: string; reason: string }>
                failed: Detail<{ userId: string; errorReason: string }>
            }
            update: {
                success: Detail<{ userId: string; changes: RecordChange }>
                failed: Detail<{ userId: string; errorReason: string }>
            }
            logoutAll: Detail<{ userId: string }>
            revokeAllSessions: Detail<{ userId: string; revoked: { success: number; failed: number } }>
        }

        // session 相关
        session: {
            elevation: {
                success: Detail<{ userId: string }>
                failed: Detail<{ userId: string; errorReason: string }>
            }
        }

        // Verifier 相关
        verifier: {
            login: {
                success: Detail<{ playerUUID: string; profileId: string }>
            }
        }

        // Profile 相关
        profile: {
            create: {
                success: Detail<{ profileId: string; userId: string }>
                failed: Detail<{ userId: string; errorReason: string }>
            }
            oauth: {
                app: {
                    authorized: Detail<{ profileId: string; appId: string }>
                    revokeAuthorize: Detail<{ profileId: string; appId: string }>
                }
            }
            delete: {
                success: Detail<{ profileId: string; reason: string }>
                failed: Detail<{ profileId: string; errorReason: string }>
            }
            update: {
                success: Detail<{ profileId: string; changes: RecordChange }>
                failed: Detail<{ profileId: string; errorReason: string }>
            }
            transferPrimary: Detail<{ fromProfileId: string; toProfileId: string; userId: string }>

            player: {
                syncManually: {
                    success: Detail<{ userId: string }>
                    failed: Detail<{ userId: string; errorReason: string }>
                }
            }
        }

        // 应用管理
        app: {
            create: {
                success: Detail<{ appId: string; userId: string }>
                failed: Detail<{ userId: string; errorReason: string }>
            }
            delete: {
                success: Detail<{ appId: string; reason: string }>
                failed: Detail<{ appId: string; errorReason: string }>
            }
            update: {
                success: Detail<{ appId: string; changes: RecordChange }>
                failed: Detail<{ appId: string; errorReason: string }>
            }
            transferOwnership: Detail<{ appId: string; fromUserId: string; toUserId: string }>

            rotateSecret: {
                success: Detail<{ appId: string }>
                failed: Detail<{ appId: string; errorReason: string }>
            }
        }
    }

    client: {
        user: {
            read: {
                success: Detail<{ appId: string; userId: string; fields: string[] }>
                failed: Detail<{ appId: string; userId: string; errorReason: string }>
            }

            update: {
                success: Detail<{ appId: string; userId: string; changes: RecordChange }>
                failed: Detail<{ appId: string; userId: string; errorReason: string }>
            }

            profile: {
                read: {
                    success: Detail<{ appId: string; profileId: string; fields: string[] }>
                    failed: Detail<{ appId: string; profileId: string; errorReason: string }>
                }

                update: {
                    success: Detail<{ appId: string; profileId: string; changes: RecordChange }>
                    failed: Detail<{ appId: string; profileId: string; errorReason: string }>
                }
            }
        }
        introspect: {
            generate: {
                success: Detail<{ appId: string; profileId: string; introspectToken: string }>
                failed: Detail<{ appId: string; profileId: string; errorReason: string }>
            }
        }
    }

    system: {
        process: {
            error: Detail<{
                type:
                    | 'processError'
                    | 'dataInconsistency'
                    | 'unexpectedInput'
                    | 'other'
                    | 'remoteServiceError'
                    | 'unexpectedResult'
                scope: string
                errorMessage: string
                context?: Record<string, AuditValue>
            }>
        }
        player: {
            create: {
                success: Detail<{ playerId: string }>
                failed: Detail<{ playerId: string; errorReason: string }>
            }
            update: {
                success: Detail<{ playerId: string; changes: RecordChange }>
                failed: Detail<{ playerId: string; errorReason: string }>
            }
        }
        site: {
            options: {
                create: {
                    success: Detail<{ optionName: string; value: string }>
                    failed: Detail<{ optionName: string; errorReason: string }>
                }
                update: {
                    success: Detail<{ changes: RecordChange }>
                    failed: Detail<{ errorReason: string }>
                }
            }
        }
        user: {
            profile: {
                player: {
                    bind: {
                        success: Detail<{ profileId: string; playerId: string }>
                        failed: Detail<{ profileId: string; playerId: string; errorReason: string }>
                    }
                    unbind: {
                        success: Detail<{ profileId: string; playerId: string }>
                        failed: Detail<{ profileId: string; playerId: string; errorReason: string }>
                    }
                }
            }
            session: {
                generate: {
                    success: Detail<{ userId: string; profileId?: string }>
                    failed: Detail<{ identifier: string; errorReason: string }>
                }
            }
        }
    }
}

type FullAuditActionTypes = CommonAuditActionTypes

export interface SecurityAuditActionTypes {
    security: {
        oauth: {
            resolveRealId: Detail<{
                appId: string
                subjectType: string
                originalSubjectId: string
                pairwiseSubjectId: string
            }>
        }
        passportGuard: {
            request: {
                blockedByIp: Detail<{ ipAddress: string; userAgent: string; level: RiskyLevel }>

                challenge: {
                    required: Detail<{ ipAddress: string; userAgent: string; level: RiskyLevel }>

                    passed: Detail<{ ipAddress: string; userAgent: string; level: RiskyLevel }>

                    failed: Detail<{ ipAddress: string; userAgent: string; level: RiskyLevel }>
                }
            }
        }
        dangerouslyRequest: {
            app: {
                rotateIntrospectRepeatedly: Detail<{ appId: string }>
                introspectNotGenerateByThisApp: Detail<{ appId: string }>
                redeemIntrospectNotBelongToThisApp: Detail<{ appId: string; targetAppId: string }>
            }
            session: {
                rotateSessionRepeatedly: Detail<{ userId: string }>
            }
            user: {
                profile: {
                    profileThatNotBelongToUser: Detail<{ userId: string; profileId: string }>
                    oauth: {
                        authThatNotBelongToUser: Detail<{ userId: string; profileId: string; appId: string }>
                        revokeProfileAuthThatNotBelongToUser: Detail<{
                            userId: string
                            profileId: string
                            appId: string
                        }>
                    }
                }
                oauth: {
                    authAppWithOtherUser: Detail<{ userId: string; targetUserId: string; appId: string }>
                    revokeOtherUserAuth: Detail<{
                        userId: string
                        targetUserId: string
                        appId: string
                    }>
                }
            }
        }
    }
}

// 类型体操
type IsLeaf<T> = T extends { _passportIsDetail: true } ? true : false

type Leaves<T, Prefix extends string = ''> = {
    [K in keyof T]: IsLeaf<T[K]> extends true ? `${Prefix}${K & string}` : Leaves<T[K], `${Prefix}${K & string}.`>
}[keyof T]

export type AuditAction = Leaves<FullAuditActionTypes>

type DetailOf<T, Path extends string> = Path extends `${infer Head}.${infer Tail}`
    ? Head extends keyof T
        ? DetailOf<T[Head], Tail>
        : never
    : Path extends keyof T
      ? T[Path] extends { _passportIsDetail: true; payload: infer P }
          ? P
          : never
      : never

export type AuditDetail<A extends AuditAction> = DetailOf<FullAuditActionTypes, A>

export type SecurityAuditAction = Leaves<SecurityAuditActionTypes>
export type SecurityAuditDetail<A extends SecurityAuditAction> = DetailOf<SecurityAuditActionTypes, A>
