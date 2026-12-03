import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { serializeHosts } from "./hosts";
import type { Revision } from "./types";

let client: S3Client | null = null;
function getClient(): S3Client | null {
  if (!process.env.R2_ENDPOINT_URL || !process.env.R2_ACCESS_KEY_ID || !process.env.R2_SECRET_ACCESS_KEY || !process.env.R2_BUCKET_NAME) return null;
  return client ||= new S3Client({ region: "auto", endpoint: process.env.R2_ENDPOINT_URL, credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY } });
}

export async function backupRevision(revision: Revision): Promise<{ status: string; key: string | null }> {
  const s3 = getClient();
  if (!s3) return { status: "disabled", key: null };
  const prefix = (process.env.R2_BACKUP_PREFIX || "hosts-hub").replace(/^\/+|\/+$/g, "");
  const key = `${prefix}/branches/${revision.branchName}/revisions/${revision.version}-${revision.id}.json`;
  const body = JSON.stringify({ ...revision, hosts: serializeHosts(revision.document, "linux") });
  await s3.send(new PutObjectCommand({ Bucket: process.env.R2_BUCKET_NAME, Key: key, Body: body, ContentType: "application/json" }));
  return { status: "backed_up", key };
}
