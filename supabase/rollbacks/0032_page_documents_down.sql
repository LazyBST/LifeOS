-- Undo for 0032_page_documents.sql. Run by hand, only if you want it gone.
-- THIS DELETES THE NOTES YOU WROTE ON AREA PAGES. No task, habit, goal or project is touched. To go back to the old area pages
-- without losing anything, switch off "New area pages" in Settings instead; you do not need this script for that.
-- If 0033_entity_pages.sql was run, run its undo script first.
-- It stops if any page exists. To go ahead anyway, take a backup, then change 'no' to 'yes' on the next line.
do $$
declare delete_my_pages text := 'no';
declare n int := 0;
begin
  if to_regclass('public.page_documents') is not null then
    execute 'select count(*) from page_documents' into n;
  end if;
  if n > 0 and delete_my_pages <> 'yes' then
    raise exception 'Stopped: % page(s) with your notes would be deleted. Read the top of this script.', n;
  end if;
  drop function if exists save_page_document(text, uuid, int, int, jsonb, text);
  drop table if exists page_document_versions;
  drop table if exists page_documents;
  delete from ui_state where key = 'area-pages';
end $$;
