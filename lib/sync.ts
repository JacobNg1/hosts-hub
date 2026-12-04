import { backupSnapshot } from "./r2";
import { getBranch } from "./repository";
import { getSchedule, markSyncRun } from "./settings";

export type SyncResult = { ok: boolean; skipped?: string; key?: string | null; at?: string };

export async function runScheduledSync(force = false): Promise<SyncResult> {
  const schedule = await getSchedule();
  const now = Date.now();
  if (!force) {
    if (!schedule.enabled) return { ok: false, skipped: "disabled" };
    if (Date.parse(schedule.startAt) > now) return { ok: false, skipped: "not-started" };
    if (schedule.lastRunAt && now - Date.parse(schedule.lastRunAt) < schedule.intervalHours * 3600_000) return { ok: false, skipped: "not-due" };
  }
  const branch = await getBranch("main");
  if (!branch) throw new Response("main 分支不存在", { status: 404 });
  const result = await backupSnapshot(branch);
  if (result.status === "disabled") throw new Response("R2 尚未配置", { status: 409 });
  if (result.status !== "backed_up") throw new Response("备份失败，请稍后重试", { status: 502 });
  const at = new Date().toISOString();
  await markSyncRun(at);
  return { ok: true, key: result.key, at };
}
