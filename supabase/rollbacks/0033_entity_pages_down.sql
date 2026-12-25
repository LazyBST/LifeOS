-- Undo for 0033_entity_pages.sql. Run by hand, only if you want it gone. Area pages are not affected.
-- What you typed on goal, project, task and journal pages stays in their notes, which the old pages show. What is lost is the
-- layout of those pages (widgets, colours, order) and their earlier versions. To go back to the old pages without losing that,
-- switch off "New goal, project, task and journal pages" in Settings instead.
-- It stops if any such page exists. To go ahead anyway, take a backup, then change 'no' to 'yes' on the next line.
do $$
declare delete_my_layouts text := 'no';
declare n int := 0;
begin
  if exists (select 1 from information_schema.columns where table_name = 'page_documents' and column_name = 'text_md') then
    select count(*) into n from page_documents where owner_type <> 'area';
    if n > 0 and delete_my_layouts <> 'yes' then raise exception 'Stopped: % page layout(s) would be deleted. Read the top of this script.', n; end if;
    delete from page_documents where owner_type <> 'area';
    update page_document_versions set reason = 'edit' where reason = 'outside';
    alter table page_documents drop column text_md, drop column if exists original_md;
    alter table page_documents drop constraint if exists page_documents_owner_type_check;
    alter table page_documents add constraint page_documents_owner_type_check check (owner_type in ('area','goal','project','task'));
    alter table page_document_versions drop constraint if exists page_document_versions_reason_check;
    alter table page_document_versions add constraint page_document_versions_reason_check check (reason in ('edit','reset','restore','conflict'));
  end if;
  drop function if exists save_page_and_text(text, uuid, int, int, jsonb, text, text, text);
  drop function if exists page_owner_text(text, uuid);
  delete from ui_state where key = 'entity-pages';
end $$;
