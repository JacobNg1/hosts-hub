import { createHash } from "node:crypto";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { serializeHosts } from "./hosts";
import { getR2Config } from "./settings";
import type { Branch, Revision } from "./types";

let cached: { fingerprint: string; client: S3Client } | null = null;

async function getTarget(): Promise<{ client: S3Client; bucket: string; prefix: string } | null> {
  const config = await getR2Config();
  if (!config) return null;
  const fingerprint = createHash("sha256").update([config.endpoint, config.accessKeyId, config.secretAccessKey, config.bucket].join("\n")).digest("hex");
  if (cached?.fingerprint !== fingerprint) {
    cached = { fingerprint, client: new S3Client({ region: "auto", endpoint: config.endpoint, credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey } }) };
  }
  return { client: cached.client, bucket: config.bucket, prefix: config.prefix };
}

const exportsOf = (document: Branch["document"]) => Object.fromEntries((["linux", "windows", "mac", "bsd"] as const).map((platform) => [platform, serializeHosts(document, platform)]));

export async function backupRevision(revision: Revision): Promise<{ status: string; key: string | null }> {
  const target = await getTarget();
  if (!target) return { status: "disabled", key: null };
  const key = `${target.prefix}/branches/${revision.branchName}/revisions/${revision.version}-${revision.id}.json`;
  const body = JSON.stringify({ schemaVersion: 1, ...revision, hosts: serializeHosts(revision.document, "linux"), exports: exportsOf(revision.document) });
  await target.client.send(new PutObjectCommand({ Bucket: target.bucket, Key: key, Body: body, ContentType: "application/json" }), { abortSignal: AbortSignal.timeout(10000) });
  return { status: "backed_up", key };
}

export async function backupSnapshot(branch: Branch): Promise<{ status: string; key: string | null }> {
  const target = await getTarget();
  if (!target) return { status: "disabled", key: null };
  const syncedAt = new Date().toISOString();
  const key = `${target.prefix}/snapshots/${branch.name}/${syncedAt.replace(/[:.]/g, "-")}.json`;
  const body = JSON.stringify({ schemaVersion: 1, kind: "snapshot", branch: branch.name, version: branch.version, updatedAt: branch.updatedAt, syncedAt, hosts: serializeHosts(branch.document, "linux"), exports: exportsOf(branch.document) });
  await target.client.send(new PutObjectCommand({ Bucket: target.bucket, Key: key, Body: body, ContentType: "application/json" }), { abortSignal: AbortSignal.timeout(10000) });
  return { status: "backed_up", key };
}
