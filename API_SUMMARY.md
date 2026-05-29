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
| 认证   | Session Cookie + bcrypt               |
| 邮件   | Nodemailer                            |

### 架构分层

```
Controller (路由处理) → Processor (业务编排) → Service (领域逻辑) → Repo (数据访问)
```

- **Controller** — 接收请求、参数校验、返回响应
- **Processor** — 组合多个 Service 完成完整业务流程
- **Service** — 单一职责的领域服务（认证、Session、Token、邮件等）
- **Repo** — 数据库访问层，封装 Prisma 操作

### 数据模型

| 模型                   | 说明                                                                         |
| ---------------------- | ---------------------------------------------------------------------------- |
| `User`                 | 用户账号（邮箱/用户名/密码/状态/角色）                                       |
| `Profile`              | 用户 Profile，关联 User 与 Player                                            |
| `Player`               | Minecraft 玩家（UUID/玩家名）                                                |
| `App`                  | 第三方/内部应用（OAuth 客户端）                                              |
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

| 方法   | 路径                         | 说明                                          | 认证       |
| ------ | ---------------------------- | --------------------------------------------- | ---------- |
| `POST` | `/api/v1/auth/register`      | 用户注册（支持 OTP 邮箱验证）                 | ❌         |
| `POST` | `/api/v1/auth/login`         | 用户登录（邮箱或用户名 + 密码）               | ❌         |
| `POST` | `/api/v1/auth/logout`        | 用户登出（支持 `{ all: true }` 登出所有设备） | ✅ Session |
| `GET`  | `/api/v1/auth/logout`        | 用户登出（GET 方式）                          | ✅ Session |
| `GET`  | `/api/v1/auth/check`         | 检查当前是否已登录                            | ✅ Session |
| `POST` | `/api/v1/auth/find-password` | 找回密码（通过邮箱发送 OTP 重置）             | ❌         |

### 2. 用户模块 (`/user`)

| 方法    | 路径                    | 说明                                            | 认证       |
| ------- | ----------------------- | ----------------------------------------------- | ---------- |
| `GET`   | `/api/v1/user/me`       | 获取当前登录用户的 Profile 信息                 | ✅ Session |
| `PATCH` | `/api/v1/user/settings` | 更新用户设置（邮箱/密码/显示名，支持 OTP 验证） | ✅ Session |

### 3. Profile 模块 (`/profile`)

| 方法    | 路径                                | 说明                                        | 认证       |
| ------- | ----------------------------------- | ------------------------------------------- | ---------- |
| `GET`   | `/api/v1/profile/list`              | 获取当前用户的 Profile 列表                 | ✅ Session |
| `GET`   | `/api/v1/profile/id/:profile_id`    | 根据 ID 获取 Profile 详情（含 Player 信息） | ✅ Session |
| `PATCH` | `/api/v1/profile/set-primary`       | 设置主 Profile                              | ✅ Session |
| `POST`  | `/api/v1/profile/select`            | 选择 Profile（需提供 Ticket）               | ✅ Session |
| `GET`   | `/api/v1/profile/select/fetch-list` | 获取可选的 Profile 列表                     | ✅ Session |
| `POST`  | `/api/v1/profile/authorize`         | 授权应用访问 Profile                        | ✅ Session |

### 4. 应用管理与 Ticket 模块 (`/app`)

| 方法   | 路径                                 | 说明                               | 认证                |
| ------ | ------------------------------------ | ---------------------------------- | ------------------- |
| `POST` | `/api/v1/app/create`                 | 创建新应用                         | ✅ Session          |
| `GET`  | `/api/v1/app/list`                   | 获取当前用户的应用列表             | ✅ Session          |
| `GET`  | `/api/v1/app/read-ticket`            | 通过 Ticket 获取关联的 App 信息    | ✅ Session          |
| `POST` | `/api/v1/app/ticket/generate`        | 生成 App Ticket（需 App 身份认证） | ✅ App              |
| `POST` | `/api/v1/app/ticket/redeem`          | 兑换 App Ticket（需 App 身份认证） | ✅ App              |
| `GET`  | `/api/v1/app/introspect/redeem`      | 验证 Introspect Token 有效性       | ✅ App + Introspect |
| `GET`  | `/api/v1/app/introspect/rotate`      | 轮换 Introspect Token              | ✅ App + Introspect |
| `GET`  | `/api/v1/app/pairwise/resolve-email` | 通过 Pairwise ID 解析真实邮箱      | ✅ App              |

### 5. 玩家绑定模块 (`/bind`)

| 方法   | 路径                        | 说明                                                | 认证                    |
| ------ | --------------------------- | --------------------------------------------------- | ----------------------- |
| `POST` | `/api/v1/bind/process-bind` | 执行玩家绑定（新账号或已有账号关联 Minecraft 玩家） | ✅ Session + Bind Token |

### 6. Verifier 模块 (`/verifier`)

| 方法  | 路径               | 说明                                                    | 认证 |
| ----- | ------------------ | ------------------------------------------------------- | ---- |
| `GET` | `/api/v1/verifier` | 验证 Minecraft 服务端回调数据（自动登录或触发绑定流程） | ❌   |

### 7. Challenge 模块 (`/challenge`)

| 方法   | 路径                | 说明                                                 | 认证 |
| ------ | ------------------- | ---------------------------------------------------- | ---- |
| `GET`  | `/api/v1/challenge` | 获取 PoW 挑战（根据 PassportGuard 风险等级调整难度） | ❌   |
| `POST` | `/api/v1/challenge` | 提交挑战答案，验证通过后下发 passKey Cookie          | ❌   |

---

## 接口详细说明

### Auth — 注册 `/api/v1/auth/register`

- **Body**: `{ data: { email, password, username? }, OTP? }`
- **流程**:
    1. 首次请求：校验邮箱/密码格式 → 发送 OTP 验证邮件 → 返回 `{ sentOTP: true }`
    2. 带 OTP 请求：创建用户 → 自动登录 → 设置 Session Cookie → 返回用户信息

### Auth — 登录 `/api/v1/auth/login`

- **Body**: `{ identifier, password }`（identifier 为邮箱或用户名）
- **返回**: 设置 `passport-session` Cookie，返回过期时间

### Auth — 登出 `/api/v1/auth/logout`

- **Body**（可选）: `{ all?: boolean }`
- `all: true` — 撤销该用户所有 Session 和 Introspect Token
- `all: false` / 无 — 仅撤销当前 Session

### Auth — 找回密码 `/api/v1/auth/find-password`

- **Body**: `{ identifier, value, newPasswd, OTP? }`
    - `identifier`: `'email'` 或 `'username'`，指定 `value` 的类型
- **流程**: 发送 OTP → 验证后重置密码

### Auth — 检查登录状态 `/api/v1/auth/check`

- **认证**: Session（可选）
- **返回**: `{ isLogin: true/false }`

### User — 获取当前用户 `/api/v1/user/me`

- **认证**: Session
- **返回**: 根据 Session 类型返回不同数据
    - Primary Session：返回全部 Profile 列表
    - 非 Primary Session：仅返回主 Profile

### User — 更新设置 `/api/v1/user/settings`

- **Body**: `{ updates: { email?, password?, display_name? }, credentials }`
- 每次只能更新一个字段，敏感字段变更需 OTP 验证

### Profile — 选择 Profile `/api/v1/profile/select`

- **Body**: `{ ticket, profile_id }`
- **认证**: Session
- **流程**: 用户在子应用授权跳转时选择本次使用的 Profile，生成 Introspect Token 并写入 Ticket
- **返回**:
    - 已授权: `{ redirect: "..." }`，前端据此执行跳转
    - 未授权: `{ not_authorized: true }`，提示用户需要先授权该应用

### App — 创建应用 `/api/v1/app/create`

- **Body**: `{ name, url, description?, iconURL? }`
    - `name`: 1–100 字符
    - `url`: 有效的 URL
    - `description`: 可选，最多 500 字符
    - `iconURL`: 可选，有效的 URL
- **认证**: Session（需 Primary Session）
- **限制**: `MEMBER` 角色不可创建，每个用户最多 5 个应用
- **返回**: 创建的 App 信息（含 `appId` 和 `secret`），HTTP 201

### App — 应用列表 `/api/v1/app/list`

- **认证**: Session
- **返回**: 当前用户名下的应用列表（最多 20 条）

### App — 通过 Ticket 获取 App 信息 `/api/v1/app/read-ticket`

- **Query**: `{ ticket }`
- **认证**: Session
- **流程**: 通过 Ticket 查找关联的 App，返回 App 基本信息（不含 secret）
- **返回**: `{ app: { id, name, description, appIcon, scopes } }`

### App — Ticket 生成 `/api/v1/app/ticket/generate`

- **Body**: `{ redirect_url }`（有效的 URL）
- **认证**: App Hook（HMAC-SHA256 签名验证）
- **返回**: `{ ticket, redirectTo }`，`redirectTo` 为 Passport 授权页地址（含 ticket 参数）

### App — Ticket 兑换 `/api/v1/app/ticket/redeem`

- **Body**: `{ ticket }`
- **认证**: App Hook（HMAC-SHA256 签名验证）
- **返回**: `{ ticketData }`（包含 appId、userId、profileId、introspectToken 等）
- **注意**: Ticket 必须已被处理（`isProcessed: true`）且允许兑换（`allowRedeem: true`）后才能兑换

### App — Introspect 验证 `/api/v1/app/introspect/redeem`

- **Header**: `x-miaomc-introspect: <introspect_token>`
- **认证**: App Hook + Introspect Hook
- **返回**: `{ introspectData }`（包含 profileId、appId、expiredAt 等，内部应用还会返回 `internalData`）

### App — Introspect 轮换 `/api/v1/app/introspect/rotate`

- **Header**: `x-miaomc-introspect: <introspect_token>`
- **认证**: App Hook + Introspect Hook
- **返回**: 新的 Introspect Token 数据（token 与 tokenData）

### App — Pairwise 邮箱解析 `/api/v1/app/pairwise/resolve-email`

- **Query**: `{ pairwise_id }`（Pairwise 标识 ID，即 Introspect Token 中返回的 `profileId`）
- **认证**: App Hook（HMAC-SHA256 签名验证）
- **返回**: `{ email }`（解析后的真实邮箱地址）
- **注意**: 只能解析本 App 关联的 Pairwise 标识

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
    - 需要挑战: `{ required: true, requirement: { difficulty, expires_at } }`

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
- **禁用机制**: 在路由所在 `router.register` 作用域内通过 `addHook('onRequest', (req) => { req.challenge = { enabled: false } })` 关闭。当前 `/api/v1/challenge` 及 App HMAC 服务端接口（ticket、pairwise、introspect）均关闭 Challenge Hook。

---

## 中间件与 Hook

| Hook             | 说明                                                                                           | 挂载位置                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `globalHook`     | 全局请求拦截，设置请求上下文（IP/UA/RequestID），PassportGuard IP 封禁检查                     | 所有请求                                                                                          |
| `sessionHook`    | 从 Cookie 解析并验证 Session，挂载 `req.session`，支持自动轮换                                 | `/auth/*`, `/user/*`, `/profile/*`, `/bind/*` 等                                                  |
| `appHook`        | 通过 HMAC-SHA256 签名验证 App 身份，挂载 `req.app`                                             | `/app/ticket/*`, `/app/introspect/*`, `/app/pairwise/*`                                           |
| `introspectHook` | 验证 Introspect Token，检查 App 归属与有效期，挂载 `req.introspect`                            | `/app/introspect/*`                                                                               |
| `bindHook`       | 从 Cookie 读取并验证 Bind Session Token，挂载 `req.bind`                                       | `/bind/*`                                                                                         |
| `challengeHook`  | 当 PassportGuard 判定需要质询时，验证 `passport-challenge-passkey` Cookie，无效则返回 HTTP 999 | 全局 preHandler，可通过子路由 `addHook('onRequest')` 设 `req.challenge = { enabled: false }` 关闭 |

## 响应格式

所有接口统一返回以下 JSON 结构：

```json
{
  "success": true | false,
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
- **拼接格式**: `{appId}:{nonce}:{expiredAt}`
- **签名公式**: `HMAC-SHA256(appId + ":" + nonce + ":" + expiredAt, app_secret)`
- **验证逻辑**:
    1. 检查必填 Headers 是否存在
    2. 检查 `expiredAt` 是否在有效范围内（不能超过当前 1 小时，允许 30 秒时钟偏差）
    3. 服务端按相同规则拼接并计算 HMAC，使用 `timingSafeEqual` 防止时序攻击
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
- **密码加密**: bcrypt
- **速率限制**: `ratelimit.service.ts`
- **安全审计**: `AuditLog` + `SecurityAuditLog` 记录操作与异常请求（如跨应用 Introspect 访问）
- **PassportGuard**: 安全计数器与评估系统，追踪可疑行为，支持 IP 封禁与 Challenge 质询
- **Pairwise**: 用户在不同应用中使用不同的匿名标识（Profile ID 一对一映射），保护隐私
- **签名防重放**: App Hook nonce + signature 组合去重（Redis lock）
