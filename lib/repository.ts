import { randomUUID } from "node:crypto";
import type { InValue, Transaction } from "@libsql/client";
import { query, sql } from "./db";
import { validateDocument } from "./hosts";
import { backupRevision } from "./r2";
import type { Branch, HostLine, Revision } from "./types";

type BranchRow = { name: string; document: string; version: number; base_revision_id: string | null; base_main_version: number; created_by: string; created_at: string; updated_at: string };
type RevisionRow = { id: string; branch_name: string; version: number; action: string; actor: string; document: string; r2_key: string | null; backup_status: string; created_at: string };
const date = (value: string) => new Date(value).toISOString();
const documentOf = (value: unknown): HostLine[] => validateDocument(typeof value === "string" ? JSON.parse(value) : value as HostLine[]);
const toBranch = (row: BranchRow): Branch => ({ name: row.name, document: documentOf(row.document), version: row.version, baseRevisionId: row.base_revision_id, baseMainVersion: row.base_main_version, createdBy: row.created_by, createdAt: date(row.created_at), updatedAt: date(row.updated_at) });
const toRevision = (row: RevisionRow): Revision => ({ id: row.id, branchName: row.branch_name, version: row.version, action: row.action, actor: row.actor, document: documentOf(row.document), r2Key: row.r2_key, backupStatus: row.backup_status, createdAt: date(row.created_at) });

async function writeTransaction<T>(run: (tx: Transaction) => Promise<T>): Promise<T> {
  if (!sql) throw new Error("TURSO_DATABASE_URL is not configured");
  const tx = await sql.transaction("write");
  try {
    const result = await run(tx);
    await tx.commit();
    return result;
  } catch (error) {
    try { await tx.rollback(); } catch { /* transaction already closed */ }
    throw error;
  } finally {
    tx.close();
  }
}

async function txQuery<T>(tx: Transaction, text: string, params: unknown[] = []): Promise<T[]> {
  const result = await tx.execute({ sql: text, args: params as InValue[] });
  return result.rows as unknown as T[];
}

function isUniqueViolation(error: unknown): boolean {
  const value = error as { code?: string; extendedCode?: string; message?: string };
  return value?.extendedCode === "SQLITE_CONSTRAINT_UNIQUE"
    || value?.extendedCode === "SQLITE_CONSTRAINT_PRIMARYKEY"
    || value?.code === "SQLITE_CONSTRAINT_UNIQUE"
    || /UNIQUE constraint failed/i.test(value?.message ?? "");
}

export async function getBranch(name: string): Promise<Branch | null> {
  const rows = await query<BranchRow>("select * from branches where name = ?", [name]);
  return rows[0] ? toBranch(rows[0]) : null;
}
export async function listBranches(): Promise<Branch[]> {
  return (await query<BranchRow>("select * from branches order by name")).map(toBranch);
}
export async function listRevisions(branchName: string): Promise<Revision[]> {
  return (await query<RevisionRow>("select * from revisions where branch_name = ? order by version desc limit 100", [branchName])).map(toRevision);
}
export async function createBranch(name: string, from: string, actor: string): Promise<Branch> {
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(name) || name === "main") throw new Response("分支名须为小写字母、数字和短横线，最长 40 字符", { status: 400 });
  const created = await writeTransaction(async (tx) => {
    const sourceRows = await txQuery<BranchRow>(tx, "select * from branches where name = ?", [from]);
    const source = sourceRows[0];
    if (!source) throw new Response("源分支不存在", { status: 404 });
    const mainRevision = await txQuery<{ id: string }>(tx, "select id from revisions where branch_name = 'main' order by version desc limit 1");
    const baseMainVersion = source.name === "main" ? source.version : source.base_main_version;
    try {
      await txQuery(tx, "insert into branches(name, base_revision_id, base_main_version, document, created_by) values (?, ?, ?, ?, ?)", [name, mainRevision[0]?.id ?? null, baseMainVersion, source.document, actor]);
    } catch (error) {
      if (isUniqueViolation(error)) throw new Response("分支已存在", { status: 409 });
      throw error;
    }
    const branchRows = await txQuery<BranchRow>(tx, "select * from branches where name = ?", [name]);
    const branch = branchRows[0];
    await txQuery(tx, "insert into revisions(id, branch_name, version, action, actor, document) values (?, ?, ?, 'create-branch', ?, ?)", [randomUUID(), branch.name, branch.version, actor, branch.document]);
    return branch;
  });
  return toBranch(created);
}
export async function commitBranch(name: string, document: HostLine[], action: string, actor: string, expectedVersion: number): Promise<Revision> {
  const normalized = validateDocument(document);
  const json = JSON.stringify(normalized);
  const revision = await writeTransaction(async (tx) => {
    const updated = await tx.execute({
      sql: "update branches set document = ?, version = version + 1, updated_at = ? where name = ? and version = ?",
      args: [json, new Date().toISOString(), name, expectedVersion],
    });
    if (updated.rowsAffected === 0) throw new Response("分支版本已变化，请刷新后重试", { status: 409 });
    const rows = await txQuery<RevisionRow>(tx,
      "insert into revisions(id, branch_name, version, action, actor, document) values (?, ?, ?, ?, ?, ?) returning id, branch_name, version, action, actor, document, r2_key, backup_status, created_at",
      [randomUUID(), name, expectedVersion + 1, action, actor, json]);
    return rows[0];
  });
  return toRevision(revision);
}
export async function mergeBranch(name: string, actor: string, mainVersion: number, sourceVersion: number): Promise<Revision> {
  if (name === "main") throw new Response("不能将 main 合并到自身", { status: 400 });
  const revision = await writeTransaction(async (tx) => {
    const mainRows = await txQuery<BranchRow>(tx, "select * from branches where name = 'main'");
    const sourceRows = await txQuery<BranchRow>(tx, "select * from branches where name = ?", [name]);
    const main = mainRows[0];
    const source = sourceRows[0];
    if (!main || !source || main.version !== mainVersion || source.version !== sourceVersion || main.version !== source.base_main_version) {
      throw new Response("main 或草稿已变化。请重新从最新 main 创建草稿，并在差异预览中确认修改", { status: 409 });
    }
    const nextVersion = main.version + 1;
    const updated = await tx.execute({
      sql: "update branches set document = ?, version = version + 1, updated_at = ? where name = 'main' and version = ?",
      args: [source.document, new Date().toISOString(), mainVersion],
    });
    if (updated.rowsAffected === 0) throw new Response("main 或草稿已变化。请重新从最新 main 创建草稿，并在差异预览中确认修改", { status: 409 });
    const rows = await txQuery<RevisionRow>(tx,
      "insert into revisions(id, branch_name, version, action, actor, document) values (?, 'main', ?, ?, ?, ?) returning id, branch_name, version, action, actor, document, r2_key, backup_status, created_at",
      [randomUUID(), nextVersion, `merge:${name}`, actor, source.document]);
    return rows[0];
  });
  return saveBackup(toRevision(revision));
}
export async function setBackupStatus(id: string, status: string, key: string | null): Promise<void> {
  await query("update revisions set backup_status = ?, r2_key = ? where id = ?", [status, key, id]);
}
export async function getRevision(id: string): Promise<Revision | null> {
  const rows = await query<RevisionRow>("select * from revisions where id = ?", [id]);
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
