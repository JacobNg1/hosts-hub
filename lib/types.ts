export type HostLine =
  | { id: string; kind: "entry"; ip: string; names: string[]; comment?: string }
  | { id: string; kind: "comment" | "blank" | "raw"; raw: string };

export type Platform = "linux" | "windows" | "mac" | "bsd";

export type Branch = {
  name: string;
  document: HostLine[];
  version: number;
  baseRevisionId: string | null;
  baseMainVersion: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type Schedule = {
  enabled: boolean;
  days: number[];
  startTime: string;
  endTime: string;
  intervalHours: number;
  timezone: string;
  lastRunAt: string | null;
};

export type Revision = {
  id: string;
  branchName: string;
  version: number;
  action: string;
  actor: string;
  document: HostLine[];
  r2Key: string | null;
  backupStatus: string;
  createdAt: string;
};
