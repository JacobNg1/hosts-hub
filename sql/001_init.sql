create table if not exists branches (
  name text primary key,
  base_revision_id text references revisions(id) on delete set null,
  document text not null default '[]',
  version integer not null default 0,
  base_main_version integer not null default 0,
  created_by text not null,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

create table if not exists revisions (
  id text primary key,
  branch_name text not null references branches(name) on delete cascade,
  version integer not null,
  action text not null,
  actor text not null,
  document text not null,
  r2_key text,
  backup_status text not null default 'pending',
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  unique(branch_name, version)
);

create table if not exists device_tokens (
  id text primary key,
  label text not null,
  token_hash text not null unique,
  scopes text not null default '["read"]',
  expires_at text,
  last_used_at text,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

create table if not exists settings (
  key text primary key,
  value text not null,
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

create index if not exists revisions_branch_created_idx on revisions(branch_name, created_at desc);

insert into branches(name, document, version, created_by)
values ('main', '[]', 0, 'system')
on conflict(name) do nothing;
