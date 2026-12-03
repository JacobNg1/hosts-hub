# Hosts Hub

Hosts Hub 是一份 hosts 的统一维护中心：网页管理 `main` 和草稿分支，API 向设备下发规范化文件，所有版本写入历史并自动备份到 Cloudflare R2。

项目目录：`/data/network_storage/Projects/hosts-hub`

## 能力

- GitHub OAuth 网页登录，只有 `GITHUB_ALLOWED_LOGIN` 允许的账号可以管理。
- 设备令牌支持 `read` / `write` 权限和过期时间；令牌只在创建时显示一次。
- `main` 是发布分支，其他分支可编辑、比较和合并。
- API 可以上传完整 hosts 文本，也可以追加结构化条目。
- 自动生成 Linux、Windows、macOS、BSD 文件；Windows 使用 CRLF，其余使用 LF。
- 每次保存生成 revision；配置 R2 后自动备份 JSON 快照和 hosts 文本。
- 注释、空行和无法识别的自定义行会原样保留。

## 本地启动

需要 Node.js 20.9+。先创建 Neon Postgres 数据库：

```bash
cp .env.example .env.local
# 填写 DATABASE_URL、AUTH_SECRET、GitHub OAuth 和 R2 配置
npm install
npm run db:migrate
npm run dev
```

GitHub OAuth 应将回调地址设置为 `http://localhost:3000/api/auth/github/callback`。生产环境把 `APP_URL` 改为 HTTPS 域名，并使用至少 32 字符的随机 `AUTH_SECRET`。R2 凭证只放 Vercel 服务端环境变量，不要放入浏览器变量或设备令牌。

## API

请求使用 `Authorization: Bearer hh_...`，设备令牌必须具备对应 scope。网页会话不需要手动传令牌。

```text
GET  /api/hosts?branch=main&platform=linux
PUT  /api/hosts?branch=main&version=3       text/plain 或 {"document":[...]}
POST /api/hosts/entries                    添加一条结构化记录
GET  /api/branches
POST /api/branches                          {"name":"lab","from":"main"}
POST /api/branches/lab/merge                {"version":3}
GET  /api/history?branch=main
POST /api/device-tokens                     管理员创建设备令牌
GET  /api/device-tokens                     管理员查看令牌元数据
DELETE /api/device-tokens/:id               撤销设备令牌
POST /api/history/:id/restore                恢复历史版本为新 revision
```

下载平台文件时使用 `platform=linux|windows|mac|bsd`。保存操作使用版本号做乐观并发校验，避免旧页面覆盖新内容。

## Vercel 部署

1. 将本目录导入 Vercel，Framework 选择 Next.js。
2. 在 Vercel Marketplace 连接 Neon Postgres，并把连接字符串注入 `DATABASE_URL`。
3. 设置 `AUTH_SECRET`、`APP_URL`、GitHub OAuth 变量和 `GITHUB_ALLOWED_LOGIN`。
4. 设置 R2 的 `R2_ENDPOINT_URL`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`、`R2_BUCKET_NAME`，可选 `R2_BACKUP_PREFIX`。
5. 部署后运行一次 `npm run db:migrate`，再访问网页登录。

Vercel 项目只负责权限、网页、API 和数据库；`linux-deploy` 只需要增加 `--source=vercel` 的下载适配。不要把 R2 或 Blob 的读写密钥放在 `.env` 之外的仓库文件中。

## 检查

```bash
npm run check
npm test
npm run build
```
