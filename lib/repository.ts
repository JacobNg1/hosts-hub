import { randomUUID } from "node:crypto";
import { query } from "./db";
import { validateDocument } from "./hosts";
import { backupRevision } from "./r2";
import type { Branch, HostLine, Revision } from "./types";

type BranchRow = { name: string; document: HostLine[]; version: number; base_revision_id: string | null; base_main_version: number; created_by: string; created_at: Date | string; updated_at: Date | string };
type RevisionRow = { id: string; branch_name: string; version: number; action: string; actor: string; document: HostLine[]; r2_key: string | null; backup_status: string; created_at: Date | string };
const date = (value: Date | string) => new Date(value).toISOString();
const toBranch = (row: BranchRow): Branch => ({ name: row.name, document: validateDocument(row.document), version: row.version, baseRevisionId: row.base_revision_id, baseMainVersion: row.base_main_version, createdBy: row.created_by, createdAt: date(row.created_at), updatedAt: date(row.updated_at) });
const toRevision = (row: RevisionRow): Revision => ({ id: row.id, branchName: row.branch_name, version: row.version, action: row.action, actor: row.actor, document: validateDocument(row.document), r2Key: row.r2_key, backupStatus: row.backup_status, createdAt: date(row.created_at) });

export async function getBranch(name: string): Promise<Branch | null> {
  const rows = await query<BranchRow>("select * from branches where name = $1", [name]);
  return rows[0] ? toBranch(rows[0]) : null;
}
export async function listBranches(): Promise<Branch[]> {
  return (await query<BranchRow>("select * from branches order by name")).map(toBranch);
}
export async function listRevisions(branchName: string): Promise<Revision[]> {
  return (await query<RevisionRow>("select * from revisions where branch_name = $1 order by version desc limit 100", [branchName])).map(toRevision);
}
export async function createBranch(name: string, from: string, actor: string): Promise<Branch> {
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(name) || name === "main") throw new Response("分支名须为小写字母、数字和短横线，最长 40 字符", { status: 400 });
  const rows = await query<BranchRow>(`with created as (
    insert into branches(name, base_revision_id, base_main_version, document, created_by)
    select $1, (select id from revisions where branch_name = 'main' order by version desc limit 1),
      case when source.name = 'main' then source.version else source.base_main_version end, source.document, $3
    from branches source where source.name = $2 returning *
  ), snapshot as (
    insert into revisions(id, branch_name, version, action, actor, document)
    select $4, name, version, 'create-branch', $3, document from created
  ) select * from created`, [name, from, actor, randomUUID()]).catch((error) => {
    if (error.code === "23505") throw new Response("分支已存在", { status: 409 });
    throw error;
  });
  if (!rows[0]) throw new Response("源分支不存在", { status: 404 });
  return toBranch(rows[0]);
}
export async function commitBranch(name: string, document: HostLine[], action: string, actor: string, expectedVersion: number): Promise<Revision> {
  const normalized = validateDocument(document);
  const rows = await query<RevisionRow>(`with changed as (
    update branches set document = $2::jsonb, version = version + 1, updated_at = now()
    where name = $1 and version = $3 returning *
  ) insert into revisions(id, branch_name, version, action, actor, document)
    select $4, name, version, $5, $6, document from changed returning *`,
  [name, JSON.stringify(normalized), expectedVersion, randomUUID(), action, actor]);
  if (!rows[0]) throw new Response("分支版本已变化，请刷新后重试", { status: 409 });
  return toRevision(rows[0]);
}
export async function mergeBranch(name: string, actor: string, mainVersion: number, sourceVersion: number): Promise<Revision> {
  if (name === "main") throw new Response("不能将 main 合并到自身", { status: 400 });
  const rows = await query<RevisionRow>(`with changed as (
    update branches main set document = source.document, version = main.version + 1, updated_at = now()
    from branches source where main.name = 'main' and source.name = $1
      and main.version = $2 and source.version = $3 and main.version = source.base_main_version
    returning main.*
  ) insert into revisions(id, branch_name, version, action, actor, document)
    select $4, name, version, $5, $6, document from changed returning *`,
  [name, mainVersion, sourceVersion, randomUUID(), `merge:${name}`, actor]);
  if (!rows[0]) throw new Response("main 或草稿已变化。请重新从最新 main 创建草稿，并在差异预览中确认修改", { status: 409 });
  return saveBackup(toRevision(rows[0]));
}
export async function setBackupStatus(id: string, status: string, key: string | null): Promise<void> {
  await query("update revisions set backup_status = $2, r2_key = $3 where id = $1", [id, status, key]);
}
export async function getRevision(id: string): Promise<Revision | null> {
  const rows = await query<RevisionRow>("select * from revisions where id = $1", [id]);
  return rows[0] ? toRevision(rows[0]) : null;
}
export async function saveBackup(revision: Revision): Promise<Revision> {
  let status = "failed", key: string | null = null;
  try { const result = await backupRevision(revision); status = result.status; key = result.key; }
  catch { /* The committed revision remains available for retry. */ }
  try { await setBackupStatus(revision.id, status, key); }
  catch { return { ...revision, backupStatus: "pending", r2Key: null }; }
  return { ...revision, backupStatus: status, r2Key: key };
}
export async function commitAndBackup(name: string, document: HostLine[], action: string, actor: string, expectedVersion: number): Promise<Revision> {
  return saveBackup(await commitBranch(name, document, action, actor, expectedVersion));
}
export async function retryBackups(): Promise<Revision[]> {
  const rows = await query<RevisionRow>("select * from revisions where backup_status <> 'backed_up' order by created_at limit 10");
  const results: Revision[] = [];
  for (const row of rows) results.push(await saveBackup(toRevision(row)));
  return results;
}
