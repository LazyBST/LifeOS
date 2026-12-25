-- LifeOS 0032: Notion-like pages. Safe to run twice; the undo script is supabase/rollbacks/0032_page_documents_down.sql.
-- Only adds two new tables and a function: no existing table or row is read or changed.
--  * page_documents: one page per owner (areas for now; goals, projects and tasks can use it later). It holds the page's own
--    text, the order of its blocks, and each widget's type and settings. Never a copy of a task, habit, goal or project.
--  * page_document_versions: earlier copies of a page, the last 50 of each.

create table if not exists page_documents (
  id uuid primary key default gen_random_uuid(),
  owner_type text not null check (owner_type in ('area','goal','project','task')),
  owner_id uuid not null,
  content jsonb not null check (jsonb_typeof(content) = 'array'),
  schema_version int not null default 1,
  revision int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_type, owner_id)
);
create table if not exists page_document_versions (
  id bigserial primary key,
  document_id uuid not null references page_documents(id) on delete cascade,
  revision int not null,
  schema_version int not null,
  content jsonb not null,
  reason text not null default 'edit' check (reason in ('edit','reset','restore','conflict')),
  saved_at timestamptz not null default now()
);
create index if not exists page_document_versions_doc_idx on page_document_versions (document_id, id desc);

alter table page_documents enable row level security;
alter table page_document_versions enable row level security;
drop policy if exists owner_all on page_documents;
drop policy if exists owner_all on page_document_versions;
create policy owner_all on page_documents for all to authenticated using (is_owner()) with check (is_owner());
create policy owner_all on page_document_versions for all to authenticated using (is_owner()) with check (is_owner());

-- Saves a page only if nobody else saved it since revision p_revision; returns no row when somebody did. Keeps the page as it
-- was: at most one copy every 10 minutes while editing, and always one before a reset, a restore or a choice between versions.
create or replace function save_page_document(
  p_owner_type text, p_owner_id uuid, p_revision int, p_schema_version int, p_content jsonb, p_reason text default 'edit'
) returns setof page_documents language plpgsql set search_path = public as $$
declare d page_documents;
begin
  select * into d from page_documents where owner_type = p_owner_type and owner_id = p_owner_id for update;
  if not found or d.revision <> p_revision then return; end if;
  if d.content = p_content then return next d; return; end if;
  if p_reason <> 'edit' or not exists (
    select 1 from page_document_versions v where v.document_id = d.id and v.saved_at > now() - interval '10 minutes'
  ) then
    insert into page_document_versions (document_id, revision, schema_version, content, reason)
      values (d.id, d.revision, d.schema_version, d.content, p_reason);
    delete from page_document_versions where document_id = d.id and id not in
      (select id from page_document_versions where document_id = d.id order by id desc limit 50);
  end if;
  return query update page_documents set content = p_content, schema_version = p_schema_version,
    revision = d.revision + 1, updated_at = now() where id = d.id returning *;
end $$;
