/**
 * i18n 消息键定义 - 用于类型安全的 i18n 支持
 * 这里定义所有 Controller 可能返回的消息键
 * 前端会根据这些键查询对应的翻译文本
 */

export const I18N_KEYS = {
    // 验证相关
    verifier: {
        invalid: 'message.verifier.invalid',
        success: 'message.verifier.success',
        no_session_token: 'message.verifier.no_session_token',
        conflict_resolution_failed: 'message.verifier.conflict_resolution_failed',
        conflict_resolved_replace: 'message.verifier.conflict_resolved_replace',
        conflict_resolved_skip: 'message.verifier.conflict_resolved_skip'
    },

    // 认证相关
    auth: {
        missing: 'message.auth.missing',
        logout: {
            not_logged_in: 'message.auth.logout.not_logged_in',
            failed: 'message.auth.logout.failed',
            success: 'message.auth.logout.success'
        },
        current_user_fetch_failed: 'message.auth.current_user_fetch_failed',
        current_user_fetched: 'message.auth.current_user_fetched',
        registration: {
            missing_fields: 'message.auth.registration.missing_fields',
            invalid_password: 'message.auth.registration.invalid_password',
            failed: 'message.auth.registration.failed',
            initiated: 'message.auth.registration.initiated',
            otp_verification_failed: 'message.auth.registration.otp_verification_failed',
            success: 'message.auth.registration.success'
        },
        login: {
            missing_fields: 'message.auth.login.missing_fields',
            invalid_credentials: 'message.auth.login.invalid_credentials',
            success: 'message.auth.login.success'
        },
        profile: {
            unauthorized: 'message.auth.profile.unauthorized',
            invalid_id: 'message.auth.profile.invalid_id',
            fetch_failed: 'message.auth.profile.fetch_failed',
            fetched: 'message.auth.profile.fetched',
            missing_fields: 'message.auth.profile.missing_fields',
            invalid_ticket: 'message.auth.profile.invalid_ticket',
            ticket_mismatch: 'message.auth.profile.ticket_mismatch',
            selected_successfully: 'message.auth.profile.selected_successfully',
            no_profiles_found: 'message.auth.profile.no_profiles_found',
            error_fetching_profile: 'message.auth.profile.error_fetching_profile',
            error_fetching_profiles: 'message.auth.profile.error_fetching_profiles',
            forbidden: 'message.auth.profile.forbidden',
            primary_changed: 'message.auth.profile.primary_changed'
        }
    },

    // 绑定相关
    bind: {
        token_missing: 'message.bind.token_missing',
        player_bind_failed: 'message.bind.player_bind_failed',
        player_bind_successful: 'message.bind.player_bind_successful'
    },

    // 错误相关
    error: {
        internal_server_error: 'error.internal_server_error'
    }
} as const

/**
 * 递归提取对象中所有最终的字符串值
 * 用于从 I18N_KEYS 常量中推导出所有可能的 i18n 键
 */
type ExtractAllValues<T> =
    T extends Record<string, infer U> ? (U extends Record<string, unknown> ? ExtractAllValues<U> : U) : T

/**
 * I18n 键类型 - 用于类型安全的 i18n 支持
 * 允许开发者使用类型检查确保返回的消息键存在于 I18N_KEYS 中
 */
export type I18nKey = ExtractAllValues<typeof I18N_KEYS>
