# MIAOMC Passport Server — 项目总结与 API 文档

## 项目概述

MIAOMC Passport Server 是 MIAOMC 平台的**统一认证与身份管理后端服务**，基于 [Fastify](https://fastify.dev/) 框架构建，使用 TypeScript 开发。它为 MIAOMC 生态中的各子应用提供用户注册、登录、Minecraft 玩家绑定、OAuth 风格的 Ticket/Introspect 授权机制，以及 Profile 管理等能力。

### 技术栈

| 层级   | 技术                                  |
| ------ | ------------------------------------- |
| 运行时 | Node.js / Bun                         |
| 框架   | Fastify 5 + fastify-type-provider-zod |
| 数据库 | PostgreSQL（Prisma ORM）              |
| 缓存   | Redis（ioredis）                      |
| 验证   | Zod 4                                 |
| 认证   | Session Cookie + Argon2id             |
| 邮件   | Nodemailer                            |

### 架构分层

```
Controller (路由处理) → Processor (业务编排) → Service (领域逻辑) → Repo (数据访问)
```

- **Controller** — 接收请求、参数校验、返回响应
- **Processor** — 组合多个 Service 完成完整业务流程（如用例编排、会话鉴权）
- **Service** — 单一职责的纯粹领域服务（认证、Session、Token、邮件等原子操作）
- **Repo** — 数据库与缓存访问层，封装 Prisma 与 Redis 操作

### 数据模型

| 模型                   | 说明                                                                         |
| ---------------------- | ---------------------------------------------------------------------------- |
| `User`                 | 用户账号（邮箱/用户名/密码/状态/角色）                                       |
| `Profile`              | 用户 Profile，关联 User 与 Player                                            |
| `Player`               | Minecraft 玩家（UUID/玩家名）                                                |
| `App`                  | 第三方/内部应用（OAuth 客户端，含 callbackUrls 回调白名单）                  |
| `AuditLog`             | 用户操作审计日志                                                             |
| `SecurityAuditLog`     | 安全事件审计日志                                                             |
| `UserAuthorizedApp`    | 用户已授权的应用                                                             |
| `ProfileAuthorizedApp` | Profile 已授权的应用                                                         |
| `Pairwise`             | Profile 与 App 的一对一匿名标识映射（用于在不同应用中使用不同的 Profile ID） |
| `SiteOptions`          | 站点配置键值对                                                               |

---

## API 接口文档

所有接口统一前缀：**`/api/v1`**

### 1. 认证模块 (`/auth`)

| 方法   | 路径                           | 说明                                                   | 认证            |
| ------ | ------------------------------ | ------------------------------------------------------ | --------------- |
| `POST` | `/api/v1/auth/register`        | 用户注册（支持 OTP 邮箱验证）                          | ❌              |
| `POST` | `/api/v1/auth/login`           | 用户登录（邮箱或用户名 + 密码）                        | ❌              |
| `POST` | `/api/v1/auth/logout`          | 用户登出（`{ all: true }` 全局登出需 Primary Session） | ✅ Session      |
| `GET`  | `/api/v1/auth/logout`          | 用户登出（GET 方式，仅注销当前会话）                   | ✅ Session      |
| `GET`  | `/api/v1/auth/check`           | 检查当前是否已登录                                     | ✅ Session 可选 |
| `POST` | `/api/v1/auth/find-password`   | 找回密码（通过邮箱发送 OTP 重置）                      | ❌              |
| `POST` | `/api/v1/auth/session/elevate` | Session 提升（输入密码提升为 Primary Session）         | ✅ Session      |

### 2. 用户模块 (`/user`)

| 方法    | 路径                                   | 说明                                              | 认证                   |
| ------- | -------------------------------------- | ------------------------------------------------- | ---------------------- |
| `GET`   | `/api/v1/user/me`                      | 获取当前登录用户及 Profile 概要（非主会话沙盒化） | ✅ Session             |
| `PATCH` | `/api/v1/user/settings`                | 更新用户设置（邮箱/密码/显示名，支持 OTP 验证）   | ✅ **Primary Session** |
| `GET`   | `/api/v1/user/me/authorization`        | 获取已授权应用列表（按主体分组）                  | ✅ **Primary Session** |
| `POST`  | `/api/v1/user/me/authorization/revoke` | 撤销指定主体对应用的授权（支持 profile / user）   | ✅ **Primary Session** |
| `GET`   | `/api/v1/user/me/activities`           | 获取当前用户的近期登录活动记录（分页、时间筛选）  | ✅ **Primary Session** |

### 3. Profile 模块 (`/profile`)

| 方法    | 路径                             | 说明                                             | 认证                   |
| ------- | -------------------------------- | ------------------------------------------------ | ---------------------- |
| `GET`   | `/api/v1/profile/list`           | 获取 Profile 列表（非 Primary 会话仅返回自身）   | ✅ Session             |
| `GET`   | `/api/v1/profile/id/:profile_id` | 获取 Profile 详情（非 Primary 会话仅限查询自身） | ✅ Session             |
| `PATCH` | `/api/v1/profile/set-primary`    | 设置主 Profile                                   | ✅ **Primary Session** |

### 4. 应用管理模块 (`/app`)

| 方法    | 路径                               | 说明                               | 认证                   |
| ------- | ---------------------------------- | ---------------------------------- | ---------------------- |
| `POST`  | `/api/v1/app/create`               | 创建新应用（限额 5 个，非 member） | ✅ **Primary Session** |
| `GET`   | `/api/v1/app/list`                 | 获取当前用户的应用列表             | ✅ **Primary Session** |
| `GET`   | `/api/v1/app/:appId`               | 获取应用详情                       | ✅ **Primary Session** |
| `PATCH` | `/api/v1/app/:appId/edit`          | 编辑应用信息                       | ✅ **Primary Session** |
| `POST`  | `/api/v1/app/:appId/delete`        | 删除应用                           | ✅ **Primary Session** |
| `POST`  | `/api/v1/app/:appId/transfer`      | 转移应用所有权（需验证主密码）     | ✅ **Primary Session** |
| `POST`  | `/api/v1/app/:appId/rotate-secret` | 轮换应用密钥                       | ✅ **Primary Session** |

### 5. OAuth 授权与凭证模块 (`/oauth`)

| 方法   | 路径                               | 说明                                              | 认证                |
| ------ | ---------------------------------- | ------------------------------------------------- | ------------------- |
| `GET`  | `/api/v1/oauth/subjects`           | 网页端：通过 Ticket 获取应用信息及可选主体列表    | ✅ Session（User 模式需 Primary Session，否则返回 need_elevation） |
| `POST` | `/api/v1/oauth/consent`            | 网页端：授权应用访问选定主体                      | ✅ Session                                                        |
| `POST` | `/api/v1/oauth/authorize`          | 网页端：最终确认主体并获取重定向跳转              | ✅ Session（User 模式需 Primary Session）                         |
| `POST` | `/api/v1/oauth/ticket/generate`    | 服务端：生成临时 OAuth Ticket                     | ✅ App (HMAC)       |
| `POST` | `/api/v1/oauth/ticket/redeem`      | 服务端：兑换 Ticket 为 Introspect Token           | ✅ App (HMAC)       |
| `GET`  | `/api/v1/oauth/introspect/redeem`  | 服务端：验证 Introspect 并换取投影裁剪用户数据    | ✅ App + Introspect |
| `POST` | `/api/v1/oauth/introspect/require` | 服务端：按需提取敏感扩展声明（email、real_id 等） | ✅ App + 可选 Introspect / Body subjectId |
| `GET`  | `/api/v1/oauth/introspect/rotate`  | 服务端：轮换 Introspect Token                     | ✅ App + Introspect |

### 6. 玩家绑定模块 (`/bind`)

| 方法   | 路径                        | 说明                                                | 认证                    |
| ------ | --------------------------- | --------------------------------------------------- | ----------------------- |
| `POST` | `/api/v1/bind/process-bind` | 执行玩家绑定（新账号或已有账号关联 Minecraft 玩家） | ✅ Session + Bind Token |

### 7. Verifier 模块 (`/verifier`)

| 方法  | 路径               | 说明                                                    | 认证 |
| ----- | ------------------ | ------------------------------------------------------- | ---- |
| `GET` | `/api/v1/verifier` | 验证 Minecraft 服务端回调数据（自动登录或触发绑定流程） | ❌   |

### 8. Challenge 模块 (`/challenge`)

| 方法   | 路径                | 说明                                                 | 认证 |
| ------ | ------------------- | ---------------------------------------------------- | ---- |
| `GET`  | `/api/v1/challenge` | 获取 PoW 挑战（根据 PassportGuard 风险等级调整难度） | ❌   |
| `POST` | `/api/v1/challenge` | 提交挑战答案，验证通过后下发 passKey Cookie          | ❌   |

### 9. 站点公开配置模块 (`/site`)

| 方法  | 路径                   | 说明                                                         | 认证 |
| ----- | ---------------------- | ------------------------------------------------------------ | ---- |
| `GET` | `/api/v1/site/configs` | 获取公开站点配置（品牌标题、简介、Logo、公告等，豁免人机质询） | ❌   |

### 10. 管理员模块 (`/admin`)

统一守卫链（挂载于 `preParsing`，早于 Body 解析与参数校验）：`sessionHook` → `adminGuardHook` → `sessionPrimaryGuardHook`。未登录或非 `staff` / `owner` 一律返回 `404`；管理员但非 Primary Session 返回 `403` 提示提权。所有写操作自动记录带 `admin.` 前缀和 `operator_id` 的审计日志。

| 方法    | 路径                                        | 说明                                                                 | 权限 / 备注                                                         |
| ------- | ------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `GET`   | `/api/v1/admin/overview`                    | 概览统计（Redis 缓存 1 小时，支持 `?refresh=true` 强制刷新）         | `staff` / `owner`                                                   |
| `GET`   | `/api/v1/admin/users`                       | 分页查询用户（支持搜索、角色、状态、含已删除筛选）                   | `staff` / `owner`                                                   |
| `GET`   | `/api/v1/admin/users/:userId`               | 获取用户详情（含关联 Profiles、Owned Apps、Authorized Apps）         | `staff` / `owner`                                                   |
| `PATCH` | `/api/v1/admin/users/:userId/status`        | 修改用户状态及理由，非 `active` 自动撤销全部 Session & Introspect    | 不能操作自己或同级/更高级角色                                       |
| `PATCH` | `/api/v1/admin/users/:userId/role`          | 修改用户全局角色，变更后自动撤销全部 Session & Introspect            | 仅 `owner`，不能操作自己或其他 `owner`                              |
| `POST`  | `/api/v1/admin/users/:userId/revoke-sessions` | 强制撤销目标用户全部 Session 和 Introspect Token                   | 不能操作自己或同级/更高级角色                                       |
| `GET`   | `/api/v1/admin/profiles`                    | 分页查询 Profile（支持按用户、状态、玩家名/UUID 搜索）               | `staff` / `owner`                                                   |
| `GET`   | `/api/v1/admin/profiles/:profileId`         | 获取单个 Profile 详情（含关联 `player`、`user` 及授权过的 Apps）      | `staff` / `owner`                                                   |
| `PATCH` | `/api/v1/admin/profiles/:profileId/status`  | 修改 Profile 状态及理由                                              | 校验所属用户角色层级（fail-closed）                                 |
| `GET`   | `/api/v1/admin/apps`                        | 分页查询应用（支持名称、状态、`is_internal`、归属用户筛选）          | `staff` / `owner`                                                   |
| `GET`   | `/api/v1/admin/apps/:appId`                 | 获取应用详情（不含 `secret`）                                        | `staff` / `owner`                                                   |
| `PATCH` | `/api/v1/admin/apps/:appId`                 | 修改应用状态、内部标识、基本信息、回调白名单或 `scopes`              | 校验归属用户层级；内部应用及 `is_internal` 仅限 `owner`             |
| `POST`  | `/api/v1/admin/apps/:appId/delete`          | 管理员强制删除应用（可选 `reason` 写入审计）                         | 校验归属用户层级；内部应用仅限 `owner`                              |
| `GET`   | `/api/v1/admin/audits`                      | 倒序分页查询操作审计日志（支持多维筛选与时间范围）                   | `staff` / `owner`                                                   |
| `GET`   | `/api/v1/admin/security-audits`             | 倒序分页查询安全审计日志（支持 `action`、`ip_address` 与时间范围）   | `staff` / `owner`                                                   |
| `GET`   | `/api/v1/admin/site-options`                | 获取全部站点配置项（含当前值、默认值与 `is_default` 标记）           | `staff` / `owner`                                                   |
| `PUT`   | `/api/v1/admin/site-options/:key`           | 更新单个站点配置项（按 key 校验类型/长度/URL 协议并刷新缓存）        | `staff` / `owner`                                                   |

---

## 接口详细说明

### Auth — 注册 `/api/v1/auth/register`

- **Body**: `{ data: { email, password, username? }, otp? }`
- **流程**:
    1. 首次请求：校验邮箱/密码格式 → 发送 OTP 验证邮件 → 返回 `{ sentOTP: true }` (HTTP 202)
    2. 带 `otp` 请求：创建用户 → 自动登录 → 设置 Session Cookie → 返回用户信息
- **返回**:
    - OTP 已发送: `{ sentOTP: true }`（HTTP 202）
    - 注册成功: `{ user_id, username, email }`（HTTP 200）

### Auth — 登录 `/api/v1/auth/login`

- **Body**: `{ identifier, password }`（identifier 为邮箱或用户名）
- **返回**: 设置 `passport-session` Cookie，返回 `{ expired_at }`

### Auth — 登出 `/api/v1/auth/logout`

- **Body**（可选）: `{ all?: boolean }`
- `all: true` — 撤销该用户所有 Session 和 Introspect Token（**仅限 Primary Session**，非 Primary 会话返回 HTTP 403）
- `all: false` / 无 — 仅撤销当前 Session
- **返回**: `{ all }`

### Auth — 找回密码 `/api/v1/auth/find-password`

- **Body**: `{ identifier, value, new_password, otp? }`
    - `identifier`: `'email'` 或 `'username'`，指定 `value` 的类型
- **流程**: 发送 OTP → 验证后重置密码
- **返回**:
    - OTP 已发送: `{ sentOTP: true }`（HTTP 202）
    - 密码已重置: `{ updated: true }`（HTTP 200）

### Auth — 检查登录状态 `/api/v1/auth/check`

- **认证**: Session（可选）
- **返回**:
    - 已登录: HTTP 200 `{ isLogin: true }`
    - 未登录: HTTP 200 `{ isLogin: false }`

### Auth — Session 提升 `/api/v1/auth/session/elevate`

- **Body**: `{ password: string }`
- **认证**: ✅ Session
- **说明**: 验证主账号密码后，将当前 Non-Primary 会话提升为 Primary 会话（`isPrimary: true`），以便执行敏感操作
- **返回**: HTTP 200 `Session elevated successfully`

### User — 获取当前用户 `/api/v1/user/me`

- **认证**: ✅ Session
- **返回**: `{ isPrimary, user, profiles, session }`
    - `isPrimary`: 当前会话是否为主会话
    - `user`: 用户基础信息（`id`, `status`, `email`, `username`, `displayName`, `globalRole`, `lastLoginAt`, `createdAt`）
    - `profiles`: 角色数组
        - **Primary Session**：返回用户绑定的全部 Profile 列表
        - **非 Primary Session**：受沙盒保护，仅返回当前会话绑定的单一 Profile（`[currentProfile]`）
    - `session`: 当前会话绑定的角色与玩家概要信息（`profileId`, `isPrimary`, `associatedPlayer`），Web 登录无绑定时为 `null`

### User — 更新设置 `/api/v1/user/settings`

- **Body**: `{ updates: { email?, password?, display_name? }, credentials? }`
- **认证**: ✅ **Primary Session**（非 Primary 会话将被 `sessionPrimaryGuardHook` 拦截为 403）
- 每次只能更新一个字段，敏感字段变更需通过 `credentials` 提供 OTP 或密码验证
- **返回**:
    - OTP 已发送: `{ sentOTP: true }`（HTTP 202）
    - 更新成功: `{ updated: true }`（HTTP 200）

### User — 获取已授权应用列表 `/api/v1/user/me/authorization`

- **认证**: ✅ **Primary Session**（非 Primary 会话将被 `sessionPrimaryGuardHook` 拦截为 403）
- **说明**: 获取当前用户自身（User 级别）以及名下所有档案（Profile 级别）已授权的应用列表，按主体聚合分组展示，已剔除应用密钥等敏感字段。响应格式为可辨识联合类型（Discriminated Union，依据 `subject_type` 区分）。
- **返回**: 数组，首项为当前用户自身级别的授权（`subject_type: "user"`），后续项为各档案级别的授权（`subject_type: "profile"`）：
    ```json
    [
        {
            "subject_type": "user",
            "subject_id": "user-uuid",
            "user": {
                "id": "user-uuid",
                "status": "active",
                "username": "Steve",
                "global_role": "member"
            },
            "authorized_apps": [
                {
                    "id": "app-uuid-1",
                    "name": "MIAOMC Cloud",
                    "description": "官方云服务",
                    "app_icon": "https://example.com/icon.png",
                    "app_url": "https://example.com",
                    "authorized_at": "2026-11-06T12:00:00.000Z"
                }
            ]
        },
        {
            "subject_type": "profile",
            "subject_id": "profile-uuid",
            "profile": {
                "id": "profile-uuid",
                "status": "active",
                "player_name": "Steve",
                "player_role": "member",
                "is_primary": true
            },
            "authorized_apps": [
                {
                    "id": "app-uuid-2",
                    "name": "MIAOMC Forum",
                    "description": "官方论坛",
                    "app_icon": "https://example.com/icon.png",
                    "app_url": "https://example.com",
                    "authorized_at": "2026-11-06T12:00:00.000Z"
                }
            ]
        }
    ]
    ```

### User — 撤销应用授权 `/api/v1/user/me/authorization/revoke`

- **Body**: `{ app_id: string, subject_type: "profile" | "user", subject_id: string }`
- **认证**: ✅ **Primary Session**（非 Primary 会话将被 `sessionPrimaryGuardHook` 拦截为 403）
- **限制**:
    - 若 `subject_type === 'profile'`：必须为当前操作者名下的 Profile，越权操作将记录安全审计并触发风控计数；
    - 若 `subject_type === 'user'`：必须为当前操作者自身；
- **注意**:
    - **幂等性保障**：撤销操作具备幂等语义，重复撤销或记录原本不存在时均返回 HTTP 200；
    - 撤销授权会删除对应的授权记录（`ProfileAuthorizedApp` 或 `UserAuthorizedApp`），使得第三方应用的 Introspect Token 立即失效；
    - **不会删除 `Pairwise` 映射**（保留用户匿名标识，以便未来重新授权时保持一致）；
- **返回**: `{ revoked: true, is_record_exist: boolean }`（HTTP 200）
    - `revoked`: 固定为 `true`，表示当前状态已确认为未授权；
    - `is_record_exist`: `true` 表示实际删除了已有记录，`false` 表示命中幂等（记录原先已不存在或已被撤销）。

### User — 获取近期活动 `/api/v1/user/me/activities`

- **Query**:
    - `offset`（可选，默认 `0`，范围 `0`–`256`）
    - `limit`（可选，默认 `20`，范围 `1`–`50`）
    - `from` / `to`（可选，ISO 8601 时间戳，支持 `Z` 与 `+08:00` 等时区偏移；若 `from > to` 返回 HTTP 400）
- **认证**: ✅ **Primary Session**（非 Primary 会话将被 `sessionPrimaryGuardHook` 拦截为 403）
- **说明**: 按时间倒序返回当前用户的近期登录活动（当前白名单包含 `user.account.login.success` 与 `user.verifier.login.success`），自动剥离内部审计字段，并在 Verifier 登录记录中回填关联的 Profile/玩家名。
- **返回**:
    ```json
    {
        "items": [
            {
                "id": 102,
                "category": "auth",
                "action": "user.account.login.success",
                "method": "password",
                "timestamp": "2026-12-19T13:50:00.000Z",
                "ip_address": "1.2.3.4",
                "user_agent": "Mozilla/5.0 ...",
                "profile": null
            },
            {
                "id": 101,
                "category": "auth",
                "action": "user.verifier.login.success",
                "method": "verifier",
                "timestamp": "2026-12-19T12:10:00.000Z",
                "ip_address": "1.2.3.4",
                "user_agent": "Mozilla/5.0 ...",
                "profile": {
                    "id": "profile-uuid",
                    "player_name": "Steve",
                    "player_uuid": "00000000-0000-0000-0000-000000000000"
                }
            }
        ],
        "total": 2,
        "offset": 0,
        "limit": 20
    }
    ```

### Profile — Profile 列表 `/api/v1/profile/list`

- **认证**: ✅ Session
- **返回**: 安全过滤后的 Profile 列表数组（已剔除 `updatedAt`, `deletedAt` 等内部字段）
    - **Primary Session**：返回该用户名下的所有 Profile
    - **非 Primary Session**：仅返回当前 Session 绑定的单一 Profile（沙盒隔离保护）

### Profile — Profile 详情 `/api/v1/profile/id/:profile_id`

- **Params**: `profile_id` — Profile UUID
- **认证**: ✅ Session
- **限制**: 只能查看属于当前用户的 Profile 详情；**非 Primary Session 仅允许查看当前绑定的 Profile，请求其他 Profile 返回 HTTP 403**
- **返回**: Profile 详细信息及关联的 Player 数据

### Profile — 设置主 Profile `/api/v1/profile/set-primary`

- **Body**: `{ profile_id: string }`
- **认证**: ✅ **Primary Session**
- **说明**: 将指定 Profile 切换为主身份（原 Primary Profile 会自动降为普通 Profile）
- **返回**: HTTP 200 `Primary profile changed successfully`

### App — 创建应用 `/api/v1/app/create`

- **Body**: `{ name, description, url, subject_type, icon_url?, scopes?, pairwise?, callback_urls? }`
    - `name`: 1–100 字符
    - `description`: 必填，1–500 字符
    - `url`: 有效的应用主页 URL
    - `subject_type`: 必填，`"user"` 或 `"profile"`（应用的授权主体类型）
    - `icon_url`: 可选，有效的应用图标 URL
    - `scopes`: 可选，字符串数组（最多 32 个，默认为 `["passport:identity:none"]`）
    - `pairwise`: 可选，布尔值（默认为 `true`，开启一对一匿名标识）
    - `callback_urls`: 可选，有效的 URL 数组（最多 20 个），用于 OAuth redirect_uri 白名单
- **认证**: ✅ **Primary Session**
- **限制**: `member` 角色不可创建，每个用户最多 5 个应用
- **返回**: `{ app_id, secret }`，HTTP 201

### App — 应用列表 `/api/v1/app/list`

- **认证**: ✅ **Primary Session**
- **返回**: 当前用户名下的应用列表（最多 20 条）

### App — 获取应用详情 `/api/v1/app/:appId`

- **Params**: `appId` — 应用 ID
- **认证**: ✅ **Primary Session**
- **限制**: 只能查看自己拥有的应用
- **返回**: 应用详细信息

### App — 编辑应用 `/api/v1/app/:appId/edit`

- **Body**: `{ app_patch: { name?, description?, icon_url?, app_url?, callback_urls?, scopes? } }`
    - `callback_urls`: 可选，有效的 URL 数组（最多 20 个），用于更新 OAuth redirect_uri 白名单
    - `scopes`: 可选，字符串数组（最多 32 个），用于更新应用申请的权限。**注意：修改 scopes 会自动撤销该应用已有的全部用户授权并使缓存失效**
- **认证**: ✅ **Primary Session**
- **限制**: 只能编辑自己拥有的应用
- **返回**: 更新后的应用信息

### App — 转移应用 `/api/v1/app/:appId/transfer`

- **Body**: `{ target: { type: 'email' | 'userId', value: string }, password: string }`
- **认证**: ✅ **Primary Session**
- **限制**: 只能转移自己拥有的应用，必须校验当前操作者的主账号密码
- **返回**: 转移成功响应

### App — 轮换密钥 `/api/v1/app/:appId/rotate-secret`

- **认证**: ✅ **Primary Session**
- **限制**: 只能轮换自己拥有的应用密钥
- **返回**: `{ secret }`（新的应用密钥）

### App — 删除应用 `/api/v1/app/:appId/delete`

- **Params**: `appId` — 应用 ID
- **Body**（可选）: `{ otp?: string }`（敏感操作可能需要 OTP 验证）
- **认证**: ✅ **Primary Session**
- **限制**: 只能删除自己拥有的应用
- **返回**: 删除结果

### OAuth — 网页端获取主体列表 `/api/v1/oauth/subjects`

- **Query**: `{ ticket: string }`
- **认证**: ✅ Session
- **返回**: 
    - **200 (成功)**: `{ subject_type, app_info, subject?, subjects? }`
        - `subject_type`: `user` 或 `profile`
        - `app_info`: `{ id, name, description, app_icon, app_url, scopes }`
        - `subject`: `user` 模式下的当前用户对象及已授权状态 (`already_consented`)
        - `subjects`: `profile` 模式下的可用 Profile 列表及各角色的已授权状态 (`already_consented`)
    - **403 (会话需提权)**: 
        - 当 Ticket 对应的 `subject_type` 为 `user` 且当前会话为非 Primary Session（次级会话）时，接口将返回 403 状态码并携带提权提示数据：
          ```json
          {
            "status": false,
            "code": 403,
            "message": "Non-primary sessions cannot fetch user subjects, please elevate your session first",
            "data": {
              "need_elevation": true
            }
          }
          ```
        - **前端行为说明**: 前端捕获到 `data.need_elevation === true` 时可直接跳转/拉起会话提升（Session Elevation）UI，提示用户提升权限后再行授权。

### OAuth — 网页端主体授权 `/api/v1/oauth/consent`

- **Body**: `{ ticket: string, subject_id: string }`
- **认证**: ✅ Session
- **返回**: `{ consent: true }`
- **说明**: 将 App 授权关系持久化写入数据库，供后续免二次授权判定。

### OAuth — 网页端确认授权 `/api/v1/oauth/authorize`

- **Body**: `{ ticket: string, subject_id: string }`
- **认证**: ✅ Session（当 Ticket 对应 `subject_type` 为 `user` 时必须为 ✅ **Primary Session**）
- **返回**: `{ authorized: true, redirect_to: string }`
- **说明**: 验证主体归属，生成 Introspect Token 绑定至 Ticket，并更新 Ticket 状态为已处理且允许兑换，返回第三方回调重定向地址。非 Primary Session 尝试授权 `user` 级主体将被 403 拒绝。

### OAuth — Ticket 生成 `/api/v1/oauth/ticket/generate`

- **Body**: `{ redirect_url: string }`（有效的 URL）
- **认证**: App Hook（HMAC-SHA256 签名验证）
- **校验**: `redirect_url` 必须匹配应用注册的 `callbackUrls` 之一，且应用至少注册了一个 callback URL
- **返回**: `{ ticket, redirect_to }`，`redirect_to` 为 Passport 网页授权登录跳转地址

### OAuth — Ticket 兑换 `/api/v1/oauth/ticket/redeem`

- **Body**: `{ ticket: string }`
- **认证**: App Hook（HMAC-SHA256 签名验证）
- **返回**: `{ introspect_token: string }`
- **注意**: Ticket 必须已被网页端确认处理（`isProcessed: true`）且允许兑换（`allowRedeem: true`）后方可兑换

### OAuth — Introspect 兑换 `/api/v1/oauth/introspect/redeem`

- **Header**: `x-miaomc-introspect: <introspect_token>`
- **认证**: App Hook + Introspect Hook
- **返回**: `{ introspect_data, required_data }`
    - `introspect_data`: 包含 `app_id`、`app_scope`、`subject_type`、`subject_id`、`subject_name`、`meta_data` 等
    - `required_data`: 根据当前 App 申请的 Scope 纯内存投影裁剪后的身份声明（`basic` / `full` / `null`）
    - 内置 10 分钟秒级 TTL 软缓存，避免高频请求频繁穿透查库

### OAuth — 按需提取敏感声明 `/api/v1/oauth/introspect/require`

- **Header**:
    - App HMAC 鉴权头（必选）：`x-miaomc-app-id`, `x-miaomc-app-nonce`, `x-miaomc-signature-expired-at`, `x-miaomc-signature`
    - `x-miaomc-introspect: <introspect_token>`（**可选**：当 Body 提供 `subjectId` 时可缺省）
- **Body**:
    ```json
    {
        "required": "email" | "real_id",
        "subjectId": "string (可选，未携带 introspect header 时必填)"
    }
    ```
- **认证**: App Hook + Introspect Hook（未携带 Header 时放行交由处理器校验）
- **主体标识符解析机制**:
    - **模式 A (Token 凭据流)**: Header 携带 `x-miaomc-introspect`，优先使用，直接基于 Redis 缓存解析主体上下文（0 次 DB 读开销）。
    - **模式 B (主体 ID 直传流)**: Header 不携带 Token，由 Body 传入 `subjectId`：
        - 若 App 启用 Pairwise：系统自动通过 Pairwise 反查原始主体并严格校验 App 归属，杜绝跨 App 串号越权；
        - 若 App 未启用 Pairwise：直接以原始主体 ID 校验授权并提取。
- **返回**: `{ email?: string, real_id?: string }`
- **权限与审计**:
    - `email`: 校验 App Scope 是否包含 `passport:identity:email`，且主体已对当前 App 授权，精准提取用户邮箱
    - `real_id`: 校验 App Scope 是否包含 `passport:identity:real_id`，且主体已对当前 App 授权，返回真实原始 ID，并记录高危安全审计日志 `security.oauth.resolveRealId`（包含租户视角 `pairwiseSubjectId`）
    - 安全防御：若传入跨应用伪造的 Pairwise ID，拦截并记录 `security.dangerouslyRequest.app.pairwiseNotBelongToThisApp`（HTTP 403）

### OAuth — Introspect 轮换 `/api/v1/oauth/introspect/rotate`

- **Header**: `x-miaomc-introspect: <introspect_token>`
- **认证**: App Hook + Introspect Hook
- **返回**: `{ introspect_token: string }`（新的 Introspect Token）

### Verifier — 验证 `/api/v1/verifier`

- **Query**: `{ data, hash }`（Minecraft 插件回调的验证数据）
    - `data`: RSA + AES-GCM 加密的 Base64 数据，解密后包含 `token_uuid`、`player_name`、`player_uuid`、`action`、`expire_at` 等字段
    - `hash`: `SHA-256(plainBase64 + verifierToken + VERIFIER_SALT)` 用于校验数据完整性
- **流程**:
    1. RSA 解密 AES 密钥 → AES-GCM 解密得到明文数据
    2. 校验数据有效期与哈希完整性
    3. 检查玩家绑定状态
    - 已绑定用户 → 自动登录，设置 `passport-session` Cookie
    - 未绑定用户 → 设置 `bind-session` Cookie，引导至绑定页

### Bind — 玩家绑定 `/api/v1/bind/process-bind`

- **认证**: Session + Bind Token Cookie（`bind-session`）
- **Body**（`type: "new"` — 新账号注册绑定）:
    ```json
    {
        "type": "new",
        "player": { "uuid": "...", "name": "..." },
        "args": { "email": "...", "password": "...", "OTP": "..." }
    }
    ```
- **Body**（`type: "existing"` — 已有账号绑定）:
    ```json
    {
        "type": "existing",
        "player": { "uuid": "...", "name": "..." },
        "args": { "identifier": "...", "password": "..." }
    }
    ```
- **返回**: 绑定结果，已有账号绑定时会设置 `passport-session` Cookie
    - 新账号绑定: `{ user: { id, email, username, global_role, created_at, updated_at, last_login_at }, profile: { id, status, user_id, player_id, is_primary, created_at } }`
    - 已有账号绑定: `{ profile: { id, status, user_id, player_id, is_primary, created_at } }`

### Challenge — 获取挑战 `/api/v1/challenge` (GET)

- **认证**: ❌
- **流程**:
    1. 根据 `PassportGuard` 评估的当前风险等级选择挑战难度
        - `LOW` → difficulty: 2
        - `MEDIUM` → difficulty: 3
        - `HIGH` → difficulty: 4
        - `CRITICAL` → difficulty: 5
        - `NONE` → 直接返回 `{ required: false }`，无需挑战
    2. 生成随机 challenge ticket，存储挑战数据到 Redis（含 required 前缀、创建时间、过期时间）
    3. 设置 `passport-challenge-ticket` Cookie（60 秒有效期）
- **返回**:
    - 无需挑战: `{ required: false }`
    - 需要挑战: `{ required: true, requirement: { challenge_ticket, difficulty, expires_at } }`

### Challenge — 提交答案 `/api/v1/challenge` (POST)

- **Body**: `{ answer: number }`
- **认证**: ❌
- **流程**:
    1. 读取 `passport-challenge-ticket` Cookie 获取挑战票据
    2. 拼接 `{ticket}:{answer}` 计算 SHA-256，验证前 N 位是否全为零（N = difficulty）
    3. 通过后生成 `passKey` 并存储到 Redis（绑定请求 IP，600 秒有效期）
    4. 设置 `passport-challenge-passkey` Cookie
    5. 清除已消费的 `passport-challenge-ticket` Cookie
- **返回**: `{ verified: true, expired_at }`
- **风控**: 失败次数过多触发 `PassportGuard` 计数，可能被限流（429）或要求更高难度挑战

### Challenge Hook — 自动质询

- **触发条件**: `PassportGuard` 评估结果为 `requiresChallenge: true`
- **流程**:
    1. 检查 `req.challenge?.enabled`，默认启用（未显式设置即视为 `true`）
    2. 若 `enabled: false`，跳过所有质询逻辑
    3. 读取 `passport-challenge-passkey` Cookie
    4. 通过 `findChallengePassKey` 验证 passKey 有效性及 IP 绑定
    5. 验证失败 → 返回 **HTTP 999** `{ code: 999, message: "CHALLENGE REQUIRED" }`，清除无效 passKey Cookie
    6. 验证通过 → 标记 `challengeVerified: true`，请求正常继续
- **禁用机制**: 在路由所在 `router.register` 作用域内通过 `addHook('onRequest', (req) => { req.challenge = { enabled: false } })` 关闭。当前 `/api/v1/challenge`、`/api/v1/site/configs` 及 App HMAC 服务端接口（ticket、pairwise、introspect）均关闭 Challenge Hook。

### Site — 获取公开站点配置 `GET /api/v1/site/configs`

- **认证**: ❌（豁免人机质询）
- **说明**: 按显式白名单返回面向前端的公开站点配置，未配置项自动回落至默认值；结果写入 Redis 汇总缓存（`site:public:configs`，TTL 300 秒），管理员通过 `/api/v1/admin/site-options/:key` 修改配置时主动失效缓存，确保更新即时生效。
- **返回**:
    ```json
    {
        "brand": {
            "title": "MIAOMC Passport",
            "description": "",
            "logo_url": "",
            "announcement": ""
        },
        "landing": {
            "hero_subtitle": "一个账号即可访问",
            "hero_title": "所有 MIAOMC 服务",
            "hero_description": "安全、可信的 MIAOMC 统一鉴权服务。\n使用统一控制台来畅游生态，构建并管理您的身份。"
        },
        "account": {
            "allow_registration_directly": false
        }
    }
    ```

### Admin — 概览统计 `GET /api/v1/admin/overview`

- **Query**: `{ refresh?: "true" | "false" }`
- **说明**: 聚合统计用户、Profile、Player、App 数量与状态分布，以及近 24 小时审计与安全事件数。默认命中 1 小时 Redis 缓存（`admin:overview:stats`）；传 `?refresh=true` 强制查库并刷新缓存。
- **返回**:
    ```json
    {
        "users": { "total": 100, "by_status": { "active": 95, "inactive": 2, "suspended": 1, "banned": 2 } },
        "profiles": { "total": 120, "by_status": { "active": 118, "inactive": 0, "suspended": 1, "banned": 1 } },
        "players": { "total": 120 },
        "apps": { "total": 12, "by_status": { "active": 10, "inactive": 1, "suspended": 1, "deleted": 3 } },
        "audits": { "last24h": 42, "security_last24h": 5 },
        "cached_at": "2026-12-05T10:00:00.000Z"
    }
    ```
    （`apps.total` 不含已删除应用，`apps.by_status.deleted` 单独统计已删除数量。）

### Admin — 用户列表 & 详情 `GET /api/v1/admin/users` & `GET /api/v1/admin/users/:userId`

- **列表 Query**: `{ offset?: number(0), limit?: number(1..100, 默认 20), search?, status?, global_role?, include_deleted?: "true" | "false" }`
    - `search` 对 `email` / `username` / `display_name` 做大小写不敏感包含匹配。
- **列表返回**: `{ items: AdminUserListItem[], total, offset, limit }`（剔除 `password`，每项附带 `count: { profiles, owned_apps }`）。
- **详情返回**: `{ user, profiles, owned_apps, authorized_apps }`。

### Admin — 修改用户状态 / 角色 / 踢下线

- **`PATCH /api/v1/admin/users/:userId/status`**
    - **Body**: `{ status: "active" | "inactive" | "suspended" | "banned", status_reason?: string | null }`
    - **说明**: 恢复为 `active` 且未显式传 `status_reason` 时自动清空理由；设为非 `active` 时顺序撤销全部 Session 与 Introspect Token。
    - **返回**: `{ user, revoked: { sessions: boolean, introspects: boolean } }`
- **`PATCH /api/v1/admin/users/:userId/role`**（仅 `owner`）
    - **Body**: `{ global_role: "member" | "moderator" | "staff" }`（不支持通过 API 提拔为 `owner`）
    - **说明**: 变更后自动顺序撤销全部 Session 与 Introspect Token，使降级立刻生效。
    - **返回**: `{ user, revoked: { sessions: boolean, introspects: boolean } }`
- **`POST /api/v1/admin/users/:userId/revoke-sessions`**
    - **返回**: `{ sessions: { revoked, failed } | null, introspects: { revoked, failed } | null }`

### Admin — Profile 列表 / 详情 & 状态变更

- **`GET /api/v1/admin/profiles`**
    - **Query**: `{ offset?, limit?, user_id?, status?, search?, include_deleted? }`（`search` 匹配玩家名或 UUID）
    - **返回**: `{ items: (Profile & { player, user })[], total, offset, limit }`
- **`GET /api/v1/admin/profiles/:profileId`**
    - **返回**: `{ profile: Profile & { player, user }, authorized_apps }`（`authorized_apps` 包含该 Profile 授权过的未删除 App 列表）
- **`PATCH /api/v1/admin/profiles/:profileId/status`**
    - **Body**: `{ status: "active" | "inactive" | "suspended" | "banned", status_reason?: string | null }`
    - **返回**: `{ profile }`

### Admin — 应用列表 / 详情 / 编辑 / 强制删除

- **`GET /api/v1/admin/apps`**
    - **Query**: `{ offset?, limit?, search?, status?, is_internal?, owner_id?, include_deleted? }`（查询 `status=deleted` 时自动包含已软删除记录）
    - **返回**: `{ items: (App & { created_by })[], total, offset, limit }`（不含 `secret`）
- **`GET /api/v1/admin/apps/:appId`**: 返回单个 `App`（不含 `secret`）。
- **`PATCH /api/v1/admin/apps/:appId`**
    - **Body**（至少传一个字段）: `{ status?: "active" | "inactive" | "suspended", is_internal?, name?, description?, icon_url?: string | null, app_url?, callback_urls?: string[], scopes?: string[] }`
    - **说明**: 所有 URL 字段仅允许 `http(s)` 协议；修改 `scopes` 自动撤销授权并清理缓存；内部应用、无归属应用及 `is_internal` 字段变更仅限 `owner`。
    - **返回**: 更新后的 `App`（不含 `secret`）。
- **`POST /api/v1/admin/apps/:appId/delete`**
    - **Body**（可选）: `{ reason?: string }`（默认 `"Admin forced app deletion"`，写入审计日志）
    - **返回**: `{ app_id, reason }`

### Admin — 审计日志 & 安全审计日志

- **`GET /api/v1/admin/audits`**
    - **Query**: `{ offset?, limit?, user_id?, operator_id?, profile_id?, action?, request_id?, from?(ISO), to?(ISO) }`
    - **返回**: `{ items: AuditLog[], total, offset, limit }`（按 `timestamp DESC, id DESC` 稳定排序）
- **`GET /api/v1/admin/security-audits`**
    - **Query**: `{ offset?, limit?, action?, ip_address?, request_id?, from?(ISO), to?(ISO) }`
    - **返回**: `{ items: SecurityAuditLog[], total, offset, limit }`（按 `timestamp DESC, id DESC` 稳定排序）

### Admin — 站点配置

- **`GET /api/v1/admin/site-options`**
    - **返回**: `Array<{ key, value, default_value, is_default }>`
    - **支持的 Key**: `site.brand.title`（string ≤100）、`site.brand.description`（string ≤500）、`site.brand.logoUrl`（空串或 `http(s)` URL ≤2000）、`site.brand.announcement`（string ≤2000）、`site.account.allowRegistrationDirectly`（boolean）
- **`PUT /api/v1/admin/site-options/:key`**
    - **Body**: `{ value: string | boolean }`
    - **返回**: `{ key, value }`（写入 DB 并同步刷新永久 Redis 缓存，写缓存失败时降级删除旧缓存）

---

## 中间件与 Hook

| Hook                      | 说明                                                                                           | 挂载位置                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `globalHook`              | 全局请求拦截，设置请求上下文（IP/UA/RequestID），PassportGuard IP 封禁检查                     | 所有请求                                                                                          |
| `sessionHook`             | 从 Cookie 解析并验证 Session，挂载 `req.session`，支持自动轮换                                 | `/auth/*`, `/user/*`, `/profile/*`, `/bind/*`, `/admin/*` 等                                      |
| `sessionRequiredHook`     | 校验请求必须携带有效的已登录 Session，未登录返回 HTTP 401                                      | 所有需要登录态的路由                                                                              |
| `sessionPrimaryGuardHook` | 校验请求必须携带 **Primary Session**，非 Primary 会话拦截并返回 HTTP 403 提示提权              | `/user/settings`, `/user/me/authorization/*`, `/profile/set-primary`, `/app/*`, `/admin/*`        |
| `adminGuardHook`          | Fail-closed 管理员守卫，校验 `staff`/`owner` 并注入 `isAdminOperation`/`operatorId`，否则返回 404 | `/admin/*`（`preParsing`，早于 Body 解析、参数校验与 `sessionPrimaryGuardHook`）                  |
| `appHook`                 | 通过 HMAC-SHA256 签名验证 App 身份，挂载 `req.app`                                             | `/oauth/ticket/*`, `/oauth/introspect/*`                                                          |
| `introspectHook`          | 验证 Introspect Token，检查 App 归属与有效期，挂载 `req.introspect`（未携带 Header 则放行置为 undefined） | `/oauth/introspect/*`                                                                             |
| `bindHook`                | 从 Cookie 读取并验证 Bind Session Token，挂载 `req.bind`                                       | `/bind/*`                                                                                         |
| `challengeHook`           | 当 PassportGuard 判定需要质询时，验证 `passport-challenge-passkey` Cookie，无效则返回 HTTP 999 | 全局 preHandler，可通过子路由 `addHook('onRequest')` 设 `req.challenge = { enabled: false }` 关闭 |

## 响应格式

所有接口统一返回以下 JSON 结构：

```json
{
  "status": true | false,
  "code": 200 | 400 | 401 | 403 | 500,
  "message": "描述信息",
  "data": { ... }
}
```

## 签名与哈希机制

### HMAC-SHA256 签名（App 请求签名）

用于 App 服务端向 Passport 发起请求时的身份与防重放验证。

- **密钥**: 该 App 自身的 `secret`（创建 App 时生成，通过 `findAppSecret(appId)` 获取，缓存 30 分钟）
- **请求 Headers**:
    - `x-miaomc-app-id`: App ID
    - `x-miaomc-app-nonce`: 随机 nonce（≤256 字符，防重放）
    - `x-miaomc-signature-expired-at`: 签名过期时间戳（秒）
    - `x-miaomc-signature`: 签名值（hex 格式）
- **拼接格式**: `{appId}:{nonce}:{expiredAt}:{rawBody}`
- **签名公式**: `HMAC-SHA256(appId + ":" + nonce + ":" + expiredAt + ":" + rawBody, app_secret)`
    - `rawBody` 为请求体的**原始 HTTP body 字符串**（即实际发送到网络上的 `application/json` 原文），无 body 时使用空字符串 `""`
    - 服务端通过 `fastify-raw-body` 插件获取原始 body 字符串，避免 `JSON.stringify` 可能导致的 key 顺序不一致问题
    - ⚠️ **签名体必须与实际传输的 body 完全一致**：签名拼接所用的字符串必须是实际 HTTP 请求发送的 raw body 原文，不能是「签名用一套序列化、发请求用另一套」。例如 PHP 的 `json_encode()` 默认会将 `/` 转义为 `\/`，如果签名时使用了 `JSON_UNESCAPED_SLASHES`（得到 `/`），但实际 POST 的 body 未经同样处理（body 中是 `\/`），则服务端验证签名的 raw body（`\/`）与客户端签名时的 body（`/`）不一致，导致签名验证失败。**规则：签名用的 body 必须就是网络上发送的那个 body 字符串，一个字节都不能差。**
- **验证逻辑**:
    1. 检查必填 Headers 是否存在
    2. 检查 `expiredAt` 是否在有效范围内（不能超过当前 1 小时，允许 30 秒时钟偏差）
    3. 服务端按相同规则拼接（使用原始 body 字符串）并计算 HMAC，使用 `timingSafeEqual` 防止时序攻击
    4. 检查 nonce + signature 组合是否已被使用过（Redis lock 去重，防重放）

### Verifier 回调哈希校验

用于 Minecraft 插件回调时的数据完整性校验。

- **拼接格式**: `{plainBase64}{verifierToken}{VERIFIER_SALT}`
    - `plainBase64` — 原始 JSON 数据的 Base64 编码（AES-GCM 解密后的中间结果）
    - `verifierToken` — 通过 `token_uuid` 从 InfoClient 获取的验证令牌
    - `VERIFIER_SALT` — 服务端配置的盐值（默认 `'abc123'`）
- **哈希公式**: `SHA-256(plainBase64 + verifierToken + VERIFIER_SALT)`

---

## 安全机制

- **Session Cookie**: `passport-session`，通过 `@fastify/cookie` 签名，HttpOnly + Secure，支持自动轮换
- **Bind Session Cookie**: `bind-session`，绑定流程临时凭证，30 分钟有效期
- **密码加密**: Argon2id（存量 bcrypt 哈希登录时静默迁移）
- **安全审计**: `AuditLog` + `SecurityAuditLog` 记录操作与异常请求（如跨应用 Introspect 访问）
- **PassportGuard**: 安全计数器与评估系统，追踪可疑行为，支持 IP 封禁与 Challenge 质询
- **Pairwise**: 用户在不同应用中使用不同的匿名标识（Profile ID 一对一映射），保护隐私
- **签名防重放**: App Hook nonce + signature 组合去重（Redis lock）
