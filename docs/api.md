# Hosts Hub API

生产地址：`https://hosts.g-tech.cc.cd`

所有响应默认 `Cache-Control: no-store`，唯一例外是 `/api/public/hosts`（key 放在查询串时允许 CDN 缓存 30 秒，见下文）。时间字段统一为 ISO 8601 UTC 字符串（如 `2026-12-03T20:34:47.823Z`）。

## 认证方式

| 方式 | 用途 | 传递方式 |
| --- | --- | --- |
| GitHub 会话 | 网页管理端，具备全部权限 | 浏览器 Cookie `hosts_hub_session` |
| 设备令牌 | 脚本/设备读写，权限为 `read` 或 `read`+`write` | `Authorization: Bearer hh_...` |
| 公开读取 key | 只读拉取 hosts，供第三方设备使用 | `Authorization: Bearer hk_...` 或 `?key=hk_...` |
| `CRON_SECRET` | 仅定时任务接口 | `Authorization: Bearer <CRON_SECRET>` |

- 设备令牌在网页“设备权限”中创建，只显示一次，可设 7/30/90/365 天有效期，撤销后立即失效
- 公开读取 key 在网页底部“公开读取 API”生成，只显示一次，数据库中只存 SHA-256
- 管理类接口（分支创建/合并、令牌、设置、重试备份）只接受会话，设备令牌无法调用
- 浏览器发起的写请求会校验 `Origin`，必须与当前域名或 `APP_URL` 一致

```bash
curl -H "Authorization: Bearer hh_xxx" https://hosts.g-tech.cc.cd/api/hosts
```

## 错误格式

```json
{ "error": "分支版本已变化，请刷新后重试" }
```

| 状态码 | 含义 |
| --- | --- |
| 400 | 参数无效（缺 version、platform 非法、文档格式错误） |
| 401 | 未认证或令牌失效/过期 |
| 403 | 权限不足、账号不在白名单、来源校验失败 |
| 404 | 分支或历史版本不存在 |
| 409 | 版本冲突（乐观锁），需要重新读取后再提交 |
| 413 | 内容超过 1 MiB |
| 503 | 数据库或服务未配置 |

## 接口一览

```text
GET    /api/hosts?branch=main&platform=linux      下载文本
GET    /api/hosts?branch=main&format=json         读取文档、版本与修改时间
PUT    /api/hosts?branch=main&version=3           覆盖保存
POST   /api/hosts/entries                         追加一条记录
POST   /api/hosts/normalize                       预览整理结果
GET    /api/branches                              分支列表
POST   /api/branches                              创建分支
POST   /api/branches/{name}/merge                 合并草稿到 main
GET    /api/history?branch=main                   最近 100 个版本
POST   /api/history/{id}/restore                  恢复历史版本
GET    /api/device-tokens                         令牌列表
POST   /api/device-tokens                         创建设备令牌
DELETE /api/device-tokens/{id}                    撤销设备令牌
POST   /api/backup                                重试备份
GET    /api/backup                                重试备份（CRON_SECRET）
GET    /api/settings                              读取设置
PUT    /api/settings                              保存 R2 或备份时间
POST   /api/settings                              轮换公开读取 key
GET    /api/sync                                  定时触发（CRON_SECRET）
POST   /api/sync                                  立即同步（管理员）
GET    /api/public/hosts                          公开只读拉取
GET    /api/export/windows                        下载 Windows 一键脚本
GET    /api/health                                健康检查
```

## hosts 文档

`document` 是行数组，三种形态：

```json
[
  { "id": "uuid", "kind": "entry", "ip": "192.168.8.1", "names": ["router", "gw"], "comment": "# 网关" },
  { "id": "uuid", "kind": "comment", "raw": "# 说明" },
  { "id": "uuid", "kind": "blank", "raw": "" }
]
```

`raw` 也用于无法解析的原始行（`kind: "raw"`），保存时原样保留。

## 读取 hosts

```http
GET /api/hosts?branch=main&platform=linux
```

- `platform`：`linux` | `windows` | `mac` | `bsd`，`windows` 返回 CRLF，其余 LF
- 返回 `text/plain`，响应头包含 `X-Hosts-Version`、`X-Hosts-Updated-At`、`Last-Modified`
- 加 `format=json` 返回：

```json
{ "branch": "main", "version": 3, "updatedAt": "2026-12-03T20:34:47.823Z", "document": [ ... ] }
```

## 保存 hosts

```http
PUT /api/hosts?branch=main&version=3
Content-Type: text/plain
```

正文可以是纯文本或 `{ "document": [...] }`。`version` 必填，必须等于当前版本，否则返回 409。

```json
{ "branch": "main", "version": 4, "revisionId": "uuid", "backupStatus": "backed_up" }
```

`backupStatus`：`backed_up` | `disabled`（未配置 R2）| `failed` | `pending`。

## 追加一条记录

```http
POST /api/hosts/entries
Content-Type: application/json
```

```json
{ "branch": "main", "version": 4, "ip": "10.0.0.2", "names": ["nas", "nas.home"], "comment": "NAS" }
```

成功返回 201，字段与保存接口一致。`version` 不匹配返回 409。

## 整理格式

```http
POST /api/hosts/normalize
Content-Type: text/plain
```

不写库，返回整理后的文本与警告：

```json
{ "content": "127.0.0.1\tlocalhost\n", "warnings": ["nas 对应多个 IP，已保留，请确认是否符合预期"] }
```

## 分支

```http
GET /api/branches
```

```json
{
  "branches": [
    {
      "name": "main",
      "document": [ ... ],
      "version": 3,
      "baseRevisionId": null,
      "baseMainVersion": 0,
      "createdBy": "system",
      "createdAt": "2026-12-01T00:00:00.000Z",
      "updatedAt": "2026-12-03T20:34:47.823Z"
    }
  ]
}
```

创建分支（管理员）：

```http
POST /api/branches
Content-Type: application/json

{ "name": "lab", "from": "main" }
```

分支名规则：小写字母开头，仅小写字母/数字/短横线，最长 40 字符，不能是 `main`。重名返回 409。

合并草稿到 main（管理员）：

```http
POST /api/branches/lab/merge
Content-Type: application/json

{ "version": 3, "sourceVersion": 2 }
```

`version` 是 main 的版本，`sourceVersion` 是草稿版本；两者都必须是最新，否则 409。

## 历史与恢复

```http
GET /api/history?branch=main
```

返回最近 100 个版本：

```json
{
  "revisions": [
    {
      "id": "uuid",
      "branchName": "main",
      "version": 4,
      "action": "update",
      "actor": "JacobNg1",
      "document": [ ... ],
      "r2Key": "hosts-hub/main/4/uuid.json",
      "backupStatus": "backed_up",
      "createdAt": "2026-12-03T20:34:47.823Z"
    }
  ]
}
```

`action` 取值示例：`update`、`add-entry`、`create-branch`、`merge:lab`、`restore:2`。

恢复（管理员，追加一个新版本，不删除历史）：

```http
POST /api/history/{id}/restore
Content-Type: application/json

{ "version": 4 }
```

## 设备令牌

```http
POST /api/device-tokens
Content-Type: application/json

{ "label": "laptop", "scopes": ["read"], "expiresAt": "2030-01-01T00:00:00Z" }
```

```json
{ "token": "hh_xxx", "label": "laptop", "scopes": ["read"], "createdBy": "JacobNg1" }
```

`scopes` 只能是 `read` / `write`；`expiresAt` 可为 `null`（长期有效），必须是未来时间。

```http
GET /api/device-tokens
```

返回 `{ "tokens": [ { "id", "label", "scopes", "expiresAt", "lastUsedAt", "createdAt" } ] }`，不含明文令牌。

```http
DELETE /api/device-tokens/{id}
```

返回 `{ "ok": true }`，立即失效。

## 备份

```http
POST /api/backup
Content-Type: application/json

{ "revisionId": "uuid" }
```

不传 `revisionId` 时重试最多 10 条未完成备份，返回 `{ "revisions": [...] }`；传了则返回 `{ "revision": {...} }`。

```http
GET /api/backup
Authorization: Bearer <CRON_SECRET>
```

供定时任务调用，行为同上（重试未完成备份）。

## 设置

```http
GET /api/settings
```

```json
{
  "r2": { "endpoint": "...", "accessKeyId": "...", "bucket": "...", "prefix": "...", "secretSet": true, "source": "database" },
  "schedule": { "enabled": true, "days": [1,2,3,4,5], "startTime": "00:00", "endTime": "23:59", "intervalHours": 0, "timezone": "Asia/Shanghai", "lastRunAt": null },
  "apiKey": { "configured": true, "hint": "hk_abc…", "createdAt": "2026-12-01T00:00:00.000Z" }
}
```

保存 R2 或备份时间：

```http
PUT /api/settings
Content-Type: application/json

{ "r2": { "endpoint": "https://<account>.r2.cloudflarestorage.com", "accessKeyId": "AK", "secretAccessKey": "SK", "bucket": "hosts", "prefix": "hosts-hub" } }
```

`secretAccessKey` 留空表示沿用已保存值；服务端用 `AUTH_SECRET` 派生密钥做 AES-256-GCM 加密后入库。

备份时间字段：

| 字段 | 说明 |
| --- | --- |
| `enabled` | 是否启用定时备份 |
| `days` | 0=周日 … 6=周六 |
| `startTime` / `endTime` | 当日时间窗，`HH:MM` |
| `intervalHours` | 0 表示不重复；可选 0.5 / 1 / 2 / 4 / 6 / 12 |
| `timezone` | IANA 时区，保存时取浏览器时区 |

轮换公开读取 key：

```http
POST /api/settings
Content-Type: application/json

{ "action": "rotate-api-key", "key": "可选的自定义 key" }
```

```json
{ "key": "hk_xxx", "configured": true, "hint": "hk_xxx…", "createdAt": "..." }
```

`key` 只在这里返回一次；旧 key 立即失效。

## 同步

```http
GET /api/sync
Authorization: Bearer <CRON_SECRET>
```

按配置的时间窗判断是否该执行；返回：

```json
{ "ok": true, "key": "hosts-hub/snapshots/main/2026-12-04T06-00-00.000Z.json", "at": "2026-12-04T06:00:00.000Z" }
```

未执行时返回 `{ "ok": false, "skipped": "disabled" }`，`skipped` 可能是 `disabled`、`not-scheduled-day`、`before-window`、`after-window`、`already-ran`、`not-due`。

立即同步（管理员，忽略时间窗）：

```http
POST /api/sync
```

## 公开读取

```http
GET /api/public/hosts?key=hk_xxx&branch=main&platform=linux
```

- 只读，不需要登录，key 可用 `?key=` 或 `Authorization: Bearer`
- `branch` 默认 `main`
- 返回 `text/plain`，响应头：

| 响应头 | 说明 |
| --- | --- |
| `X-Hosts-Branch` | 分支名 |
| `X-Hosts-Version` | 版本号 |
| `X-Hosts-Updated-At` | 最后修改时间（ISO 8601） |
| `X-Hosts-Server-Time` | 服务器当前时间 |
| `Last-Modified` | HTTP 标准时间，可用于条件请求 |
| `ETag` | 内容指纹，可用于条件请求 |

条件请求：带 `If-None-Match`（匹配 ETag）或 `If-Modified-Since`（内容未变化）时返回 `304`，不返回正文。

缓存：key 通过 `?key=` 传递时，响应为 `Cache-Control: public, max-age=0, s-maxage=30`，Vercel 边缘节点缓存 30 秒，修改分支后最多约 30 秒生效；缓存过期后回源一次（东京区域，约 150ms）。key 通过 `Authorization` 头传递时不缓存（`no-store`）。

```bash
KEY=hk_xxx

# 正文
curl -sS "https://hosts.g-tech.cc.cd/api/public/hosts?key=$KEY"

# 时间戳
curl -sS -D - -o /dev/null "https://hosts.g-tech.cc.cd/api/public/hosts?key=$KEY" \
  | grep -iE 'x-hosts-|last-modified'

# 条件请求
LM=$(curl -sS -D - -o /dev/null "https://hosts.g-tech.cc.cd/api/public/hosts?key=$KEY" \
  | awk -F': ' 'tolower($1)=="last-modified"{print $2}' | tr -d '\r')
curl -sS -o /dev/null -w '%{http_code}\n' \
  -H "If-Modified-Since: $LM" \
  "https://hosts.g-tech.cc.cd/api/public/hosts?key=$KEY"
```

## Windows 一键脚本

```http
GET /api/export/windows?branch=main
```

需要会话或设备令牌，返回 `apply-hosts.bat`：

1. 双击运行时自动请求 UAC 管理员权限；首次运行提示输入公开读取 key（`hk_...`），保存在同目录 `hosts-hub-key.txt`
2. 首次运行会在同目录（与 `<分支>` 目录同级）生成 `refresh-hosts-cache.bat`，双击即提权并刷新 DNS 缓存
3. 优先用系统自带 `curl.exe` 拉取（无 curl 时回退 PowerShell），key 走 `?key=`，可命中 30 秒边缘缓存，带 `If-Modified-Since`
4. 保存到同目录 `<分支>\hosts`
5. 复制为系统目录中的真实 hosts 文件，旧版软链接会被替换；原实体文件首次替换前备份为 `hosts.bak`
6. `ipconfig /flushdns`（失败时回退 `Clear-DnsClientCache`）
7. 校验系统 hosts 与下载内容一致，并实际解析文件中的名称；验证失败会报错而不是提示成功

没有 key、key 无效、网络失败或内容异常时立即退出，不修改系统文件。

```bat
apply-hosts.bat          :: 默认分支
apply-hosts.bat lab      :: 指定分支
```

## 健康检查

```http
GET /api/health
```

```json
{ "ok": true, "service": "hosts-hub" }
```

不返回任何私有数据；数据库不可用时返回 503。

## 典型流程

```bash
BASE=https://hosts.g-tech.cc.cd
TOKEN=hh_xxx

# 1. 读取当前版本
curl -sS -H "Authorization: Bearer $TOKEN" "$BASE/api/hosts?format=json"

# 2. 基于该版本覆盖保存
curl -sS -X PUT -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: text/plain" \
  --data-binary @hosts.txt \
  "$BASE/api/hosts?version=3"

# 3. 追加一条
curl -sS -X POST -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"version":4,"ip":"10.0.0.9","names":["cache"]}' \
  "$BASE/api/hosts/entries"
```

版本冲突时重新读取 `version` 再提交；不要并发写同一分支。
