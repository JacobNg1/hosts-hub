create table if not exists branches (
  name text primary key,
  base_revision_id uuid,
  document jsonb not null default '[]'::jsonb,
  version integer not null default 0,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists revisions (
  id uuid primary key,
  branch_name text not null references branches(name) on delete cascade,
  version integer not null,
  action text not null,
  actor text not null,
  document jsonb not null,
  r2_key text,
  backup_status text not null default 'pending',
  created_at timestamptz not null default now(),
  unique(branch_name, version)
);

do $$ begin
  alter table branches add constraint branches_base_revision_fk
    foreign key (base_revision_id) references revisions(id) on delete set null;
exception when duplicate_object then null;
end $$;

create table if not exists device_tokens (
  id uuid primary key,
  label text not null,
  token_hash text not null unique,
  scopes text[] not null default '{read}',
  expires_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists revisions_branch_created_idx on revisions(branch_name, created_at desc);
create index if not exists device_tokens_hash_idx on device_tokens(token_hash);

alter table branches add column if not exists base_main_version integer not null default 0;

insert into branches(name, document, version, created_by)
values ('main', '[]'::jsonb, 0, 'system')
on conflict (name) do nothing;
