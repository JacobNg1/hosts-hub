import { randomUUID } from "node:crypto";
import { query } from "./db";
import { validateDocument } from "./hosts";
import { backupRevision } from "./r2";
import type { Branch, HostLine, Revision } from "./types";

type BranchRow = { name: string; document: HostLine[]; version: number; base_revision_id: string | null; created_by: string; created_at: Date | string; updated_at: Date | string };
type RevisionRow = { id: string; branch_name: string; version: number; action: string; actor: string; document: HostLine[]; r2_key: string | null; backup_status: string; created_at: Date | string };

const date = (value: Date | string) => new Date(value).toISOString();
const toBranch = (row: BranchRow): Branch => ({ name: row.name, document: validateDocument(row.document), version: row.version, baseRevisionId: row.base_revision_id, createdBy: row.created_by, createdAt: date(row.created_at), updatedAt: date(row.updated_at) });
const toRevision = (row: RevisionRow): Revision => ({ id: row.id, branchName: row.branch_name, version: row.version, action: row.action, actor: row.actor, document: validateDocument(row.document), r2Key: row.r2_key, backupStatus: row.backup_status, createdAt: date(row.created_at) });

export async function getBranch(name: string): Promise<Branch | null> {
  const rows = await query<BranchRow>("select * from branches where name = $1", [name]);
  return rows[0] ? toBranch(rows[0]) : null;
}

export async function listBranches(): Promise<Branch[]> {
  const rows = await query<BranchRow>("select * from branches order by name", []);
  return rows.map(toBranch);
}

export async function listRevisions(branchName: string): Promise<Revision[]> {
  const rows = await query<RevisionRow>("select * from revisions where branch_name = $1 order by version desc limit 100", [branchName]);
  return rows.map(toRevision);
}

export async function createBranch(name: string, from: string, actor: string): Promise<Branch> {
  if (!/^[a-z][a-z0-9-]{0,39}$/i.test(name) || name === "main") throw new Error("分支名只能使用字母、数字和短横线");
  const source = await getBranch(from);
  if (!source) throw new Error("源分支不存在");
  const rows = await query<BranchRow>("insert into branches(name, base_revision_id, document, version, created_by) values ($1, (select id from revisions where branch_name = $2 order by version desc limit 1), $3::jsonb, $4, $5) returning *", [name, from, JSON.stringify(source.document), source.version, actor]);
  return toBranch(rows[0]);
}

export async function commitBranch(name: string, document: HostLine[], action: string, actor: string, expectedVersion: number): Promise<Revision> {
  const normalized = validateDocument(document);
  const id = randomUUID();
  const branch = await query<BranchRow>("update branches set document = $2::jsonb, version = version + 1, updated_at = now() where name = $1 and version = $3 returning *", [name, JSON.stringify(normalized), expectedVersion]);
  if (!branch[0]) throw new Error("分支版本已变化，请刷新后重试");
  const rows = await query<RevisionRow>("insert into revisions(id, branch_name, version, action, actor, document) values ($1, $2, $3, $4, $5, $6::jsonb) returning *", [id, name, branch[0].version, action, actor, JSON.stringify(normalized)]);
  return toRevision(rows[0]);
}

export async function setBackupStatus(id: string, status: string, key: string | null): Promise<void> {
  await query("update revisions set backup_status = $2, r2_key = $3 where id = $1", [id, status, key]);
}

export async function getRevision(id: string): Promise<Revision | null> {
  const rows = await query<RevisionRow>("select * from revisions where id = $1", [id]);
  return rows[0] ? toRevision(rows[0]) : null;
}

export async function commitAndBackup(name: string, document: HostLine[], action: string, actor: string, expectedVersion: number): Promise<Revision> {
  const revision = await commitBranch(name, document, action, actor, expectedVersion);
  try {
    const result = await backupRevision(revision);
    await setBackupStatus(revision.id, result.status, result.key);
    return { ...revision, backupStatus: result.status, r2Key: result.key };
  } catch (error) {
    await setBackupStatus(revision.id, "failed", null);
    throw new Error(`数据已保存，但 R2 备份失败：${error instanceof Error ? error.message : "未知错误"}`);
  }
}
