# MIAOMC Passport Server

MIAOMC Passport Server 是 MIAOMC 生态的**统一身份认证与账号中心后端服务**，基于 Fastify 5 + TypeScript + Prisma + PostgreSQL + Redis 构建，提供用户认证、Minecraft 玩家身份（Profile）绑定、OAuth 风格的 Ticket/Introspect 第三方应用授权、风控质询、后台运维管理及前端静态托管能力。

> 完整接口说明与数据模型请查阅 **[docs/API_SUMMARY.md](./docs/API_SUMMARY.md)**。

---

## 核心特性

- **现代密码安全与无感迁移**：基于 `node:crypto` 的 **Argon2id**（OWASP 基线参数 + 有界并发控制），支持老账号 bcrypt 哈希在登录成功后通过 CAS 原子无感升级为 Argon2id。
- **双模式会话隔离（Primary / Non-Primary）**：支持网页端账号密码登录与游戏端 Verifier 免密快捷登录；非主会话受沙盒限制，高敏操作（改密、改邮箱、授权管理、近期活动、后台管理）强制要求验证主密码提权。
- **Minecraft 玩家与多身份管理**：支持用户绑定多个 Minecraft Profile、切换主身份、同步玩家名与权限组。
- **第三方应用开放平台**：提供 HMAC-SHA256 应用鉴权、临时 Ticket 兑换、Introspect Token 轮换、按 Scope 裁剪用户声明与 **Pairwise 跨应用匿名标识**，保护用户隐私。
- **风控与人机质询（PassportGuard）**：内置多维度 IP 风险评估（支持 IPv6 `/64` 归并）、自动限流封禁与动态难度 PoW 质询（HTTP 999）。
- **审计与用户近期活动**：全链路操作审计与安全事件审计，用户可通过 `GET /api/v1/user/me/activities` 查阅近期登录记录与设备信息。
- **站点动态配置与后台运维**：提供独立的管理员 API（`/api/v1/admin/*`）与公开站点配置接口（`/api/v1/site/configs`，Redis 缓存 + 变更即时失效）。
- **前后端一体托管**：检测到 `assets/view/` 静态产物时自动托管主站与后台 SPA（并对 `/admin/*` 静态资源执行服务端角色鉴权隔离），未放置时自动退化为纯 API 模式。

---

## 技术栈与分层架构

| 层级       | 技术选型                                     |
| ---------- | -------------------------------------------- |
| 运行时     | Node.js `>= 24.19.0` / Bun `>= 1.5`          |
| Web 框架   | Fastify 5 + `fastify-type-provider-zod`      |
| 数据持久化 | PostgreSQL + Prisma 7（`@prisma/adapter-pg`）|
| 缓存与风控 | Redis（`ioredis`）                           |
| 参数校验   | Zod 4                                        |
| 密码与邮件 | `node:crypto` Argon2id + Nodemailer          |

请求处理遵循严格四层分离：

```text
Controller (路由与参数校验) → Processor (业务编排与鉴权) → Service (单一领域逻辑) → Repo (数据库与缓存)
```

---

## 快速开始（本地开发）

### 1. 环境准备

- **Node.js** `>= 24.19.0`（或 **Bun** `>= 1.5`）与 **pnpm**
- **PostgreSQL**（推荐 17+）
- **Redis**（推荐 7+）

### 2. 安装依赖与初始化配置

```bash
pnpm install
cp .example.env .env
```

按需编辑 `.env`（数据库连接、Redis、SMTP、CORS、`APP_SECRET`、`APP_VERIFIER_SALT` 等）。如果启用游戏端 Verifier 功能，请将对应 RSA 私钥放入 `keys/private.key`。

### 3. 生成 Prisma Client 并执行迁移

```bash
npx prisma generate
pnpm migrate
```

### 4. 启动开发服务

```bash
pnpm dev
```

服务默认监听 `http://localhost:3005`，所有接口统一前缀为 `/api/v1`。

---

## 生产部署

### 方式一：单二进制部署（Bun）

借助 Bun 可将服务端打包为单个零依赖可执行文件：

```bash
# 1. 生成 Prisma Client 并构建 JS 产物（自动注入 version 与 git build hash）
pnpm build

# 2. 编译为单二进制可执行文件（--trim 可裁剪未使用的运行时 API，显著减小体积）
bun build ./dist/app.js --compile --minify --trim --outfile ./dist/passport
```

> 若目标服务器架构不同，可附加 `--target=bun-linux-x64` 或 `--target=bun-linux-arm64` 进行交叉编译。

部署到服务器时，运行目录只需保留极简结构：

```text
passport/
├── passport              # 单二进制可执行文件（chmod 755）
├── .env                  # 运行时环境变量（建议 chmod 640）
├── keys/                 # Verifier 私钥目录（建议目录 700、私钥 600）
│   └── private.key
└── assets/view/          # 可选：放入 passport-view 构建产物即可自动托管前端
    ├── index.html
    └── admin/index.html
```

在目录内直接启动：

```bash
./passport
```

> **提示**：单二进制不包含 Prisma CLI，首次部署或后续数据库表结构变更时，请通过仓库中的 `prisma/migrations/` 执行 `pnpm migrate`（或 `npx prisma migrate deploy`）。

### 方式二：Docker Compose 部署

项目内置多阶段 [Dockerfile](./Dockerfile) 与 [docker-compose.yml](./docker-compose.yml)（包含 PostgreSQL 17 与 Redis 7）：

```bash
# 1. 准备 .env 与 keys/private.key（如需托管前端，将构建产物放入 assets/view/）
cp .example.env .env

# 2. 首次或升级时执行数据库迁移
docker compose --profile migrate run --rm migrate

# 3. 启动服务
docker compose up -d --build
```

---

## 前端静态托管说明

- 默认读取工作目录下的 `assets/view`（可通过 `.env` 中的 `APP_VIEW_DIR` 覆盖）。
- 若 `assets/view/index.html` 或 `assets/view/admin/index.html` 存在，启动时会自动开启静态托管；否则自动退化为纯 API 模式。
- `/admin` 及 `/admin/assets/*` 受服务端管理员会话校验保护，非 `staff` / `owner` 访问后台页面将回落主站 SPA，直接请求后台静态资源返回 `404`。

---

## 常用脚本

| 命令                   | 说明                                                     |
| ---------------------- | -------------------------------------------------------- |
| `pnpm dev`             | 启动热重载开发服务器（`tsx --watch`）                    |
| `pnpm build`           | 生成 Prisma Client 并使用 `tsup` 打包到 `dist/`          |
| `pnpm start`           | 使用 Node.js 运行构建产物 `dist/app.js`                  |
| `pnpm migrate`         | 执行生产环境数据库迁移（`prisma migrate deploy`）        |
| `pnpm test`            | 校验 `i18n` 键一致性并运行全量离线 Jest 测试套件         |
| `pnpm lint`            | 运行 ESLint 与 Prettier 代码检查                         |
| `pnpm validate:i18n`   | 单独校验 `i18n.json` 与类型定义是否一致                  |
| `pnpm explain:key`     | 反查解码带 base64url 变量的 Redis Cache Key              |
| `pnpm mock:verifier`   | 启动本地 Mock Verifier 调试服务与调试界面                |

> 测试套件内置完整的内存版数据库（`MemoryDb`）、内存缓存与内存发件箱（`src/test/harness/`），**无需连接外部 PostgreSQL、Redis 或 SMTP 即可离线全量运行 `pnpm test`**。

---

## 相关文档与生态仓库

- **接口与数据模型文档**：[docs/API_SUMMARY.md](./docs/API_SUMMARY.md)
- **前端项目**：[MIAOMC-Server/passport-view](https://github.com/MIAOMC-Server/passport-view)
- **Node.js 接入 SDK**：[MIAOMC-Server/passport-node-sdk](https://github.com/MIAOMC-Server/passport-node-sdk)
