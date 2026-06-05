/*
邮件系统类型定义

遵循：用户/系统 - 操作 - 类型 的结构设计原则

结构说明：
- user.xxx.OTP: 用户触发的 OTP 验证邮件
- user.xxx.notify: 系统自动发送的通知邮件

useGlobalCooldown: 是否使用全局冷却（防止频繁发送）
lang: 多语言标签 { zh: 中文, en: 英文 }
*/

// Single Source of Truth: 运行时配置既是数据也是类型来源
export const MAIL_ACTIONS_CONFIG = {
    user: {
        // OTP 验证类
        register: {
            OTP: { payload: { useGlobalCooldown: true, lang: { zh: '注册验证码', en: 'Registration OTP' } } }
        },
        resetPassword: {
            OTP: { payload: { useGlobalCooldown: true, lang: { zh: '重置密码验证码', en: 'Password Reset OTP' } } }
        },
        changeEmail: {
            OTP: { payload: { useGlobalCooldown: true, lang: { zh: '更改邮箱验证码', en: 'Email Change OTP' } } }
        },
        twoFactorSetup: {
            OTP: { payload: { useGlobalCooldown: true, lang: { zh: '设置双因素认证验证码', en: '2FA Setup OTP' } } }
        },
        twoFactorDisable: {
            OTP: { payload: { useGlobalCooldown: true, lang: { zh: '禁用双因素认证验证码', en: '2FA Disable OTP' } } }
        },
        sensitiveOperation: {
            OTP: {
                payload: { useGlobalCooldown: true, lang: { zh: '敏感操作验证码', en: 'Sensitive Operation OTP' } }
            }
        },
        userAppDelete: {
            OTP: {
                payload: { useGlobalCooldown: true, lang: { zh: '应用删除验证码', en: 'App Deletion OTP' } }
            }
        },

        // 通知类
        emailChanged: {
            notify: { payload: { useGlobalCooldown: false, lang: { zh: '邮箱更改通知', en: 'Email Changed' } } }
        },
        passwordChanged: {
            notify: { payload: { useGlobalCooldown: false, lang: { zh: '密码更改通知', en: 'Password Changed' } } }
        },
        newLogin: {
            notify: { payload: { useGlobalCooldown: false, lang: { zh: '新设备登录通知', en: 'New Login' } } }
        },
        playerBind: {
            notify: { payload: { useGlobalCooldown: false, lang: { zh: '账户绑定通知', en: 'Player Bind' } } }
        },
        suspiciousActivity: {
            notify: { payload: { useGlobalCooldown: false, lang: { zh: '异常活动通知', en: 'Suspicious Activity' } } }
        },
        appDeleted: {
            notify: { payload: { useGlobalCooldown: false, lang: { zh: '应用删除通知', en: 'App Deleted' } } }
        }
    }
} as const

// 类型工具：判断是否为叶子节点（包含 payload 属性）
type IsLeaf<T> = T extends { payload: unknown } ? true : false

// 类型工具：递归提取所有路径
type ExtractPaths<T> = T extends object
    ? {
          [K in keyof T]-?: K extends string ? (IsLeaf<T[K]> extends true ? K : `${K}.${ExtractPaths<T[K]>}`) : never
      }[keyof T]
    : never

// 提取 payload 类型
type PayloadOf<T> = T extends { payload: infer P } ? P : never

// 通过字符串路径自动提取 payload
type PayloadByPath<Config, Path extends string> = Path extends `${infer A}.${infer B}.${infer C}`
    ? A extends keyof Config
        ? B extends keyof Config[A]
            ? C extends keyof Config[A][B]
                ? PayloadOf<Config[A][B][C]>
                : never
            : never
        : never
    : never

// 导出类型（全部从运行时配置推导）
export type MailAction = ExtractPaths<typeof MAIL_ACTIONS_CONFIG>
export type MailPayload<T extends MailAction> = PayloadByPath<typeof MAIL_ACTIONS_CONFIG, T>

// 派生类型
export type OTPMailAction = Extract<MailAction, `${string}.OTP`>
export type NotificationMailAction = Extract<MailAction, `${string}.notify`>

// 获取 lang 类型
export type MailActionLang<T extends MailAction> = MailPayload<T>['lang']
