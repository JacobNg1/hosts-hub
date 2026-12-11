# Hosts Hub

一份 hosts 的维护中心，支持上传、网页编辑、API 添加条目、私有下发、草稿发布、历史恢复和 R2 备份。R2 与定时备份可在网页配置，并提供带 key 的公开读取接口。代码独立于 linux-deploy，部署到 Vercel；主数据和权限保存在 Turso/libSQL（SQLite）。

## 维护方式

- `main` 是正式版本；每个草稿只维护一份源文件，生成 Linux、Windows、macOS、BSD 四种下载。Windows 为 CRLF，其他为 LF，不额外添加机器专属主机名。
- 上传仅载入编辑区，保存才生效。整理格式去除同一 IP/域名的重复映射，保留注释、空行和未知行；同名多 IP 不会擅自覆盖，会显示提示。
- 保存、追加条目、合并、恢复均检查版本号。主数据和历史在同一 SQL 事务中写入。恢复创建新版本，旧记录保留。
- 合并前并排展示 main 和草稿。main 在草稿建立后有更新时拒绝覆盖，需从最新 main 重新建立草稿并确认差异；初版不做自动三方合并。
- 历史保留在数据库，页面显示最近 100 个版本。R2 为独立备份，按分支/版本/UUID 保存包含原始结构和四平台文本的 JSON 快照。
- R2 配置和同步周期保存在数据库，Secret 使用 `AUTH_SECRET` 派生的密钥加密。定时任务把当前 `main` 写成快照，不改变版本历史。

## 本地运行

需要 Node.js 20.12+（部署建议 Node.js 22）。

```bash
npm ci
cp .env.example .env.local
# 在 .env.local 中填写 Turso 和 GitHub OAuth 配置
npm run db:migrate
npm run dev
```

迁移会读取 `.env.local`，也支持进程环境中的配置；重复执行不覆盖数据。本地开发可用 `TURSO_DATABASE_URL=file:./local.db`；生产必须有真实的 Turso 数据库，不使用 Vercel 临时文件系统保存数据。

配置说明：

| 变量 | 用途 |
| --- | --- |
| `TURSO_DATABASE_URL` | Turso 数据库地址，本地为 `file:./local.db`，生产为 `libsql://...` |
| `TURSO_AUTH_TOKEN` | Turso 数据库令牌，本地文件数据库不需要 |
| `AUTH_SECRET` | 至少 32 字符的随机会话签名密钥 |
| `APP_URL` | 网站地址，本地为 `http://localhost:3000`，生产为 HTTPS 域名 |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | 新建 GitHub OAuth App 后取得的客户端配置，与 gh 命令行登录不同 |
| `GITHUB_ALLOWED_LOGIN` | 允许管理的 GitHub 账号，多个用逗号分隔；为空时禁止登录 |
| `R2_ENDPOINT_URL` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET_NAME` | 可选的初始 R2 配置；网页保存后优先使用数据库中的配置 |
| `R2_BACKUP_PREFIX` | 环境变量模式下的对象前缀，默认 `hosts-hub` |
| `CRON_SECRET` | `/api/backup`、`/api/sync` 与 Vercel Cron 的服务端鉴权值 |

OAuth 回调地址：`https://你的域名/api/auth/github/callback`。本地测试可单独建立一个 OAuth App，回调为 `http://localhost:3000/api/auth/github/callback`。仅请求 GitHub 基本用户身份，不需要仓库写权限。

## 权限和 API

完整接口说明见 [docs/api.md](docs/api.md)，部署与推送说明见 [docs/deploy.md](docs/deploy.md)。

网页通过 GitHub 登录后管理。设备在页面创建独立的随机令牌，只显示一次；数据库仅保存 SHA-256 摘要。默认设备只读，可选择读写权限和有效期，撤销后立即失效。设备令牌没有管理分支和令牌的权限。

所有 hosts 数据接口都需要会话或 `Authorization: Bearer hh_...`。设备令牌放 Header，不放 URL；不要使用 GitHub/Vercel 账户令牌代替设备令牌。下载返回 `Cache-Control: no-store`。公开读取接口的 `hk_...` 是只读 key，可以放在 `?key=`，脚本用它来命中边缘缓存。

```text
GET    /api/hosts?branch=main&platform=linux      下载已保存的文本
GET    /api/hosts?branch=main&format=json         获取文档及 version
PUT    /api/hosts?branch=main&version=3           text/plain，或 {"document":[...]}
POST   /api/hosts/entries                        {"branch":"main","version":3,"ip":"10.0.0.2","names":["nas"],"comment":"NAS"}
POST   /api/hosts/normalize                      text/plain，预览整理结果，不写库
GET    /api/branches
POST   /api/branches                             {"name":"lab","from":"main"}，管理员
POST   /api/branches/lab/merge                   {"version":3,"sourceVersion":1}，管理员
GET    /api/history?branch=main
POST   /api/history/:id/restore                  {"version":3}，追加恢复版本
GET    /api/device-tokens                        管理员，仅令牌元数据
POST   /api/device-tokens                        {"label":"laptop","scopes":["read"],"expiresAt":"2030-01-01T00:00:00Z"}
DELETE /api/device-tokens/:id                    管理员
POST   /api/backup                              {"revisionId":"..."}，管理员重试；{} 重试最多 10 条
GET    /api/backup                              仅 CRON_SECRET 服务令牌
GET    /api/settings                            管理员，读取 R2/周期/API key 状态
PUT    /api/settings                            {"r2":{...}} 或 {"schedule":{...}}，管理员
POST   /api/settings                            {"action":"rotate-api-key","key":"可选"}，管理员
POST   /api/sync                                管理员，立即同步一次
GET    /api/sync                                仅 CRON_SECRET，按周期判断后执行
GET    /api/public/hosts?key=...&platform=linux  公开读取，返回文本与时间戳响应头
GET    /api/export/windows?branch=main           下载 Windows 一键脚本 apply-hosts.bat
GET    /api/health                              仅返回是否连通，无私有数据
```

`platform` 支持 `linux|windows|mac|bsd`。文本上传限制 1 MiB；版本缺失返回 400，权限不足返回 403，版本冲突返回 409。未知文本行会保留，发布前请确认内容；系统不自动测试 DNS 或删除无法连接的地址。

### Windows 一键脚本

`/api/export/windows` 生成的 `apply-hosts.bat` 放在任意固定目录运行即可：

- 双击运行时自动请求 UAC 管理员权限；也可用 `apply-hosts.bat lab` 覆盖默认分支
- 优先用系统自带 `curl.exe` 拉取，没有时回退 PowerShell；key 通过查询串传递，可命中 30 秒边缘缓存
- 首次运行提示输入公开读取 API Key，保存在同目录 `hosts-hub-key.txt`，之后不再询问
- 首次运行还会在同目录（与 `<分支>` 目录同级）生成 `refresh-hosts-cache.bat`，双击即可提权并刷新 DNS 缓存
- 没有 key、key 无效、网络失败或内容异常时立即退出，不创建目录、不改动系统 hosts
- hosts 保存到同目录 `<分支>\hosts`，再复制为系统目录中的真实 `hosts` 文件；旧版软链接会被替换，避免 DNS 服务无权读取 OneDrive/用户目录中的链接目标
- 首次替换前把原文件备份为 `hosts.bak`，随后刷新 DNS 缓存；`ipconfig /flushdns` 失败时回退 `Clear-DnsClientCache`
- 最后校验系统文件内容并实际解析 hosts 中的名称；任一验证失败都不会提示应用成功
- 请求带 `If-Modified-Since`，内容未变化时跳过下载
- 脚本只访问本站，不接触 R2 或其他服务

公开接口的响应头包含 `X-Hosts-Branch`、`X-Hosts-Version`、`X-Hosts-Updated-At`、`X-Hosts-Server-Time` 和 `Last-Modified`；带 `If-Modified-Since` 且内容未变化时返回 `304`。

## R2 备份和故障恢复

每次保存先提交数据库历史，再尝试写入私有 R2。备份失败不会伪装成保存失败：返回已保存的版本及 `failed` 状态，网页可重试。未配置 R2 时显示“R2 未配置”，不能视为已备份。

`vercel.json` 每天 03:00 UTC 安排一次最多 10 条的补备份，需要配置 `CRON_SECRET`。调度并非实时承诺；初版失败积压超过 10 条时可手动反复重试。参见 [Vercel Cron 管理](https://vercel.com/docs/cron-jobs/manage-cron-jobs)。

网页“恢复”使用数据库中的历史；若整个数据库丢失，可从 R2 JSON 的 `document` 或 `exports` 取出文本重新上传。初版不提供整库一键灾难恢复，也不把设备令牌明文备份到 R2。

## R2 配置、定时同步与公开 API

网页底部的“R2 与定时同步”面板可以：

- 保存 R2 Endpoint、Access Key、Secret、Bucket 和前缀。Secret 加密后入库，留空表示沿用已保存值；保存后数据库配置优先于环境变量。
- 备份方式：不自动备份 / 定时自动备份；执行日支持每天或按周一至周日选择。
- 当日首次备份时间和当日备份结束时间定义一个时间窗，重复频率支持不重复、0.5、1、2、4、6、12 小时；时间窗内到达最近的备份时间点时执行一次 `main` 快照。
- 生成或自定义公开读取 key，只显示一次，数据库只保存 SHA-256 摘要。

Vercel Hobby 计划的 Cron 只能每天执行一次，因此 `vercel.json` 只保留每日兜底；更细的周期由 `.github/workflows/sync.yml` 每 30 分钟调用一次 `/api/sync`。需要在 GitHub 仓库 Secrets 中配置与 Vercel 相同的 `CRON_SECRET`。

公开读取：

```bash
curl -H "Authorization: Bearer <key>" https://hosts-hub.vercel.app/api/public/hosts
curl "https://hosts-hub.vercel.app/api/public/hosts?key=<key>&platform=windows"
```

响应为纯文本，响应头包含：

| 响应头 | 含义 |
| --- | --- |
| `X-Hosts-Version` | main 当前版本号 |
| `X-Hosts-Updated-At` | main 最后更新时间（ISO 8601） |
| `X-Hosts-Server-Time` | 本次请求的服务器时间（ISO 8601） |

key 也可以放在 `Authorization: Bearer` 中，避免出现在 URL 和访问日志里。

## Vercel 配置顺序

1. 将私有仓库 `JacobNg1/hosts-hub` 导入 Vercel，Framework 选 Next.js，使用 Node.js 22。
2. 在 Marketplace 连接 Turso，确认 `TURSO_DATABASE_URL` 和 `TURSO_AUTH_TOKEN` 已注入。
3. 配置随机 `AUTH_SECRET`、正式 `APP_URL`、独立 GitHub OAuth App 及允许账号。密钥使用服务端 Secret，不使用 `NEXT_PUBLIC_` 前缀。
4. 配置 `CRON_SECRET`；R2 桶保持私有，可在网页“R2 与定时同步”中填写，也可继续用环境变量。
5. 在 GitHub 仓库 Secrets 中配置同一个 `CRON_SECRET`，启用 `.github/workflows/sync.yml` 的 30 分钟调度。
6. 在本地对该 Turso 数据库运行 `npm run db:migrate`；部署后验证白名单登录、只读设备下载、保存/恢复、R2 快照和公开读取 API。

Preview 使用独立测试数据库和密钥，不连生产数据。未配置凭据时页面可以展示登录入口，但不能管理真实 hosts。部署完成后再为 linux-deploy 接入下载适配，不在本项目安装用户机器的系统 hosts。

## 验证

```bash
npm run check
npm test
npx playwright install chromium
npm run test:ui
npm run build
```

服务测试使用内存 SQLite/libSQL、假凭证和模拟 S3，覆盖迁移、事务回滚、并发版本、权限、撤销、过期、上传校验、备份失败、设置加密、公开 API 和同步周期。浏览器组件测试使用真实管理组件和模拟 API，覆盖编辑保存、冲突时保留文本、文件上传、设备令牌和手机布局；不代替真实 GitHub OAuth、Turso 与 R2 的上线联调。
