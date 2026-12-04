# 部署与推送

## 推送代码

`main` 是生产分支，推送到 GitHub 后由 Vercel 自动构建部署。`dev` 与 `main` 保持同步。

### github.com:443 被阻断时

现象：`git push` 报 `GnuTLS recv error (-110)` 或 `Failed to connect to github.com port 443`，但 `https://api.github.com` 可以正常访问。通常是对 `github.com` 的 443 连接被网络阻断，`ssh.github.com` 的 443 端口仍可用。

先确认 SSH 可用：

```bash
ssh -p 443 -T git@ssh.github.com
```

返回 `Hi <用户名>! You've successfully authenticated...` 即表示本机 `~/.ssh/id_ed25519` 已添加到 GitHub 账号。

单次推送，不改动 remote：

```bash
git -c url."ssh://git@ssh.github.com:443/".insteadOf="https://github.com/" push origin main dev
```

长期生效，二选一：

```bash
# 只改本仓库
git remote set-url origin ssh://git@ssh.github.com:443/JacobNg1/hosts-hub.git

# 或全局改写所有 GitHub HTTPS 地址
git config --global url."ssh://git@ssh.github.com:443/".insteadOf "https://github.com/"
```

### 确认部署状态

Vercel 会在提交上写入 GitHub commit status，可用 API 查询（`api.github.com` 不受影响）：

```bash
SHA=$(git rev-parse HEAD)
curl -s "https://api.github.com/repos/JacobNg1/hosts-hub/commits/$SHA/status" \
  | grep -o '"state": *"[a-z]*"' | head -1
```

`success` 表示部署完成；`pending` 时等待几十秒再查。

## 运行区域

`vercel.json` 把函数固定在东京 `hnd1`，与 Turso 数据库（`aws-ap-northeast-1`）同区域。公开 hosts 接口的热连接延迟约 150ms；`?key=` 方式的响应在边缘缓存 30 秒。

## 本地检查

提交前跑一遍：

```bash
npx tsc --noEmit
npm test
npm run build
```
