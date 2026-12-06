import { getSession } from "@/lib/auth";
import { getBranch, listBranches } from "@/lib/repository";
import Dashboard from "./dashboard";
import Starfield from "./starfield";

export default async function Home() {
  const session = await getSession();
  if (!session) {
    return <main className="login-shell"><Starfield /><div className="login-card"><span className="eyebrow">HOSTS HUB</span><h1>统一维护一份 hosts</h1><p>登录后管理 main、草稿分支、设备令牌和 R2 历史备份。</p><a className="button primary" href="/api/auth/github">使用 GitHub 登录</a><p className="muted">网页只允许配置的 GitHub 账号访问，设备通过独立令牌读取。</p></div></main>;
  }
  try {
    const [branches, main] = await Promise.all([listBranches(), getBranch("main")]);
    return <Dashboard actor={session.login} initialBranches={branches} initialMain={main} />;
  } catch (error) {
    return <main className="login-shell"><Starfield /><div className="login-card"><span className="eyebrow">DATABASE REQUIRED</span><h1>还差数据库配置</h1><p>{error instanceof Error ? error.message : "TURSO_DATABASE_URL 未配置"}</p><p className="muted">复制 .env.example，配置 Turso 的 TURSO_DATABASE_URL 后运行 npm run db:migrate。</p></div></main>;
  }
}
