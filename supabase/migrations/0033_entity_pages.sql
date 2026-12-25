-- LifeOS 0033: pages for goals, projects, tasks and journal days. Safe to run twice; the undo script is
-- supabase/rollbacks/0033_entity_pages_down.sql. No existing row is changed: two columns and two functions are added, and two
-- checks accept one more word each.
--  * The words on such a page are also kept in the item's own notes (goals/projects/tasks.notes_md, journal_entries.body_md), so
--    the Claude connector, the reviews and the search keep working. page_documents.text_md is those notes as the page last saw
--    them; when they differ, somebody else wrote there, and the page takes that in before it ever writes again.
--  * page_documents.original_md is the notes as they were before the item had a page. It is never changed.
--  * A journal day has no row until something is written, so its page is found by its date: the last 8 digits of owner_id.

alter table page_documents drop constraint if exists page_documents_owner_type_check;
alter table page_documents add constraint page_documents_owner_type_check check (owner_type in ('area','goal','project','task','journal'));
alter table page_document_versions drop constraint if exists page_document_versions_reason_check;
alter table page_document_versions add constraint page_document_versions_reason_check check (reason in ('edit','reset','restore','conflict','outside'));
alter table page_documents add column if not exists text_md text not null default '';
alter table page_documents add column if not exists original_md text;

create or replace function page_owner_text(p_owner_type text, p_owner_id uuid) returns text language plpgsql stable set search_path = public as $$
declare t text;
begin
  case p_owner_type
    when 'goal' then select notes_md into t from goals where id = p_owner_id;
    when 'project' then select notes_md into t from projects where id = p_owner_id;
    when 'task' then select notes_md into t from tasks where id = p_owner_id;
    when 'journal' then select body_md into t from journal_entries where entry_date = to_date(right(p_owner_id::text, 8), 'YYYYMMDD');
    else null;
  end case;
  return coalesce(t, '');
end $$;

-- save_page_document, plus the words. p_text: the page's words, written to the item's notes, but only if nobody changed those
-- since the page last saw them (the caller can tell from text_md in the answer). Null: the words did not change.
-- p_seen: notes written elsewhere that p_content now includes; they are remembered as seen and left exactly as they are.
create or replace function save_page_and_text(
  p_owner_type text, p_owner_id uuid, p_revision int, p_schema_version int, p_content jsonb, p_reason text, p_text text, p_seen text default null
) returns setof page_documents language plpgsql set search_path = public as $$
declare d page_documents; r page_documents; now_text text;
begin
  -- one writer at a time per item
  case p_owner_type
    when 'goal' then perform 1 from goals where id = p_owner_id for update;
    when 'project' then perform 1 from projects where id = p_owner_id for update;
    when 'task' then perform 1 from tasks where id = p_owner_id for update;
    when 'journal' then perform 1 from journal_entries where entry_date = to_date(right(p_owner_id::text, 8), 'YYYYMMDD') for update;
    else raise exception 'No notes for %', p_owner_type;
  end case;
  select * into d from page_documents where owner_type = p_owner_type and owner_id = p_owner_id for update;
  if not found or d.revision <> p_revision then return; end if;
  now_text := page_owner_text(p_owner_type, p_owner_id);
  select * into r from save_page_document(p_owner_type, p_owner_id, p_revision, p_schema_version, p_content, p_reason);
  if p_seen is not null then
    if now_text = p_seen then update page_documents set text_md = p_seen where id = d.id; end if;
  elsif p_text is not null and now_text = d.text_md then
    if now_text <> p_text then
      case p_owner_type
        when 'goal' then update goals set notes_md = p_text, updated_at = now() where id = p_owner_id;
        when 'project' then update projects set notes_md = p_text, updated_at = now() where id = p_owner_id;
        when 'task' then update tasks set notes_md = p_text where id = p_owner_id;
        when 'journal' then insert into journal_entries (entry_date, body_md) values (to_date(right(p_owner_id::text, 8), 'YYYYMMDD'), p_text)
          on conflict (entry_date) do update set body_md = excluded.body_md, updated_at = now();
      end case;
    end if;
    update page_documents set text_md = p_text where id = d.id;
  end if;
  return query select * from page_documents where id = d.id;
end $$;
