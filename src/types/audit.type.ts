export type AuditActionType =
    // Verifier
    | 'verifier_failed'
    | 'verifier_success'
    // Auth - Register
    | 'user_registration_initiated'
    | 'user_registration_successful'
    | 'user_registration_failed'
    // Auth - Login
    | 'user_login_failed'
    | 'user_login_successful'
    // Auth - Logout
    | 'user_logout_failed'
    | 'user_logout_successful'
    // Auth - Profile Select
    | 'auth_profile_select_failed'
    | 'auth_profile_select_success'
    // Auth - Settings
    | 'user_settings_update_failed'
    | 'user_settings_update_success'
    // Bind
    | 'bind_player_failed'
    | 'bind_player_success'
    | 'player_bind_new_failed'
    | 'player_bind_new_success'
    | 'player_bind_existing_failed'
    | 'player_bind_existing_success'
    // Client
    | 'client_introspect_failed'
    | 'client_introspect_success'
    | 'client_token_generate_success'
    | 'client_token_generate_failed'
    | 'client_introspect_exchange_failed'
    | 'client_introspect_exchange_success'
    | 'client_introspect_exchange_profile_selection_required'
    | 'client_ticket_redeem_failed'
    | 'client_ticket_redeem_mismatch'
    | 'client_ticket_redeem_success'
    // Introspect Processor
    | 'introspect_read_failed'
    | 'introspect_read_success'
    | 'introspect_rotate_failed'
    | 'introspect_rotate_success'
    | 'introspect_ticket_create_failed'
    | 'introspect_ticket_create_success'
    | 'introspect_token_create_failed'
    | 'introspect_token_create_success'
    // Profile
    | 'player_primary_change_failed'
    | 'player_primary_change_success'
    // Session
    | 'session_generate_failed'
    | 'session_generate_success'
    // Verifier Conflict
    | 'verifier_conflict_resolve_failed'
    | 'verifier_conflict_resolve_replace_success'
    | 'verifier_conflict_resolve_skip_success'
    // Player Service
    | 'player_profile_created'
    | 'player_profile_deleted'
    | 'fix_duplicate_player_names_initiated'
    | 'fix_duplicate_player_name_success'
    | 'fix_duplicate_player_names_failed'
