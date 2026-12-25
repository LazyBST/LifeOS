import 'server-only';
import { admin } from '@/lib/supabase/admin';
import { getArea } from './areas';
import { getUiState, setUiState } from './uistate';
import { PAGE_SCHEMA_VERSION, checkPage, defaultPage, journalPageDate, type PageBlock, type PageOwner } from '@/lib/page/doc';
import { blocksFromMarkdown, markdownFromBlocks, mergeText } from '@/lib/page/markdown';
import type { UUID } from '@/lib/types/db';

export type PageDoc = { owner_type: PageOwner; owner_id: UUID; content: PageBlock[]; schema_version: number; revision: number; updated_at: string; /** the item's own notes as this page last saw them (not on areas) */ text_md?: string };
export type SaveReason = 'edit' | 'reset' | 'restore' | 'conflict';
export const SAVE_REASONS: SaveReason[] = ['edit', 'reset', 'restore', 'conflict'];
/** 'outside': the page took in notes that were changed somewhere else */
type AnyReason = SaveReason | 'outside';
export type PageVersion = { id: number; revision: number; reason: AnyReason; saved_at: string };

const COLS = 'owner_type,owner_id,content,schema_version,revision,updated_at';
/** areas have no notes of their own, and work without migration 0033 */
const cols = (type: PageOwner) => (type === 'area' ? COLS : `${COLS},text_md`);
type DbError = { message: string; code?: string };
function fail(what: string, e: DbError): never {
  if (e.code === '42703' || /save_page_and_text|page_owner_text|text_md/.test(e.message)) throw new Error('Run supabase/migrations/0033_entity_pages.sql first.');
  if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(e.code ?? '')) throw new Error('Run supabase/migrations/0032_page_documents.sql first.');
  throw new Error(`${what}: ${e.message}`);
}

// ---- the switch -----------------------------------------------------------------

const SETTING = 'area-pages';
/** Off until it is switched on in Settings. Switching it off only brings the old pages back; the notes stay stored. */
export const areaPagesOn = async (): Promise<boolean> => (await getUiState<unknown>(SETTING).catch(() => null)) === true;
export async function setAreaPages(on: boolean): Promise<void> {
  if (on) {
    const { error } = await admin().from('page_documents').select('id').limit(1);
    if (error) fail('page_documents', error);
  }
  await setUiState(SETTING, on);
}

const ENTITY_SETTING = 'entity-pages';
/** The same for goals, projects, tasks and the journal: a switch of its own, off until it is switched on. */
export const entityPagesOn = async (): Promise<boolean> => (await getUiState<unknown>(ENTITY_SETTING).catch(() => null)) === true;
export async function setEntityPages(on: boolean): Promise<void> {
  if (on) {
    const { error } = await admin().from('page_documents').select('text_md').limit(1);
    if (error) fail('page_documents', error);
  }
  await setUiState(ENTITY_SETTING, on);
}

// ---- pages ------------------------------------------------------------------------

export async function getPage(type: PageOwner, id: UUID): Promise<PageDoc | null> {
  const { data, error } = await admin().from('page_documents').select(cols(type)).eq('owner_type', type).eq('owner_id', id).maybeSingle();
  if (error) fail('page', error);
  return (data as PageDoc | null) ?? null;
}

const NOTES = { goal: 'goals', project: 'projects', task: 'tasks' } as const;
/** The item's own notes, straight from its row. A journal day without an entry has none. */
async function ownerNotes(type: Exclude<PageOwner, 'area'>, id: UUID): Promise<string> {
  if (type === 'journal') {
    const date = journalPageDate(id);
    if (!date || Number.isNaN(Date.parse(date))) throw new Error('No such day.');
    const { data, error } = await admin().from('journal_entries').select('body_md').eq('entry_date', date).maybeSingle();
    if (error) throw new Error(`journal: ${error.message}`);
    return (data?.body_md as string | undefined) ?? '';
  }
  const { data, error } = await admin().from(NOTES[type]).select('notes_md').eq('id', id).is('deleted_at', null).maybeSingle();
  if (error) throw new Error(`notes: ${error.message}`);
  if (!data) throw new Error(`No such ${type}.`);
  return (data.notes_md as string | null) ?? '';
}

/**
 * The page, made on first open from the notes the item already has. Two first opens at once make one page, and an edited page
 * is never made again. When its notes were changed elsewhere since (Claude, an older screen), the page takes that in first.
 */
export async function openPage(type: PageOwner, id: UUID): Promise<PageDoc> {
  if (type === 'area') {
    const have = await getPage(type, id);
    if (have) return have;
    if (!(await getArea(id))) throw new Error('No such area.');
    return create(type, id, defaultPage(id), {});
  }
  const [have, notes] = await Promise.all([getPage(type, id), ownerNotes(type, id)]);
  if (!have) return create(type, id, defaultPage(id, type, blocksFromMarkdown(notes)), { text_md: notes, original_md: notes });
  if (have.text_md === notes) return have;
  const merged = await store({ type, id, revision: have.revision, content: mergeText(have.content, notes), reason: 'outside', seen: notes });
  return merged ?? (await getPage(type, id)) ?? have; // saved by someone else at that very moment: the next open takes it in
}

async function create(type: PageOwner, id: UUID, content: PageBlock[], more: object): Promise<PageDoc> {
  const { error } = await admin().from('page_documents').upsert({ owner_type: type, owner_id: id, content, schema_version: PAGE_SCHEMA_VERSION, ...more }, { onConflict: 'owner_type,owner_id', ignoreDuplicates: true });
  if (error) fail('page', error);
  const made = await getPage(type, id);
  if (!made) throw new Error('Could not create the page.');
  return made;
}

/** The one place a page is written. Null when it is no longer at `revision`. */
async function store(o: { type: PageOwner; id: UUID; revision: number; content: PageBlock[]; reason: AnyReason; /** the words, when they changed */ text?: string | null; /** notes from elsewhere that `content` now has */ seen?: string }): Promise<PageDoc | null> {
  const args = { p_owner_type: o.type, p_owner_id: o.id, p_revision: o.revision, p_schema_version: PAGE_SCHEMA_VERSION, p_content: o.content, p_reason: o.reason };
  const { data, error } = await (o.type === 'area' ? admin().rpc('save_page_document', args) : admin().rpc('save_page_and_text', { ...args, p_text: o.text ?? null, p_seen: o.seen ?? null }));
  if (error) fail('page', error);
  return ((data ?? []) as PageDoc[])[0] ?? null;
}

export type SaveResult = { saved: boolean; page: PageDoc; /** its notes were changed elsewhere meanwhile: open the page again to take that in */ behind?: true };
/**
 * Stores the page if it is still at `revision`; otherwise changes nothing and hands back the page as it is now. The words also go
 * to the item's own notes, but only when they changed: folding a widget never rewrites a note.
 */
export async function savePage(o: { type: PageOwner; id: UUID; revision: number; content: unknown; reason?: SaveReason }): Promise<SaveResult> {
  const content = checkPage(o.content), before = await getPage(o.type, o.id);
  if (!before) throw new Error('This page no longer exists.');
  if (before.revision !== o.revision) return { saved: false, page: before };
  const words = o.type === 'area' ? null : markdownFromBlocks(content);
  const text = words !== null && words !== markdownFromBlocks(before.content) ? words : null;
  const row = await store({ ...o, content, reason: o.reason ?? 'edit', text });
  if (row) return { saved: true, page: row, ...(text !== null && row.text_md !== text ? { behind: true as const } : {}) };
  const now = await getPage(o.type, o.id);
  if (!now) throw new Error('This page no longer exists.');
  return { saved: false, page: now };
}

// ---- history ----------------------------------------------------------------------

async function docId(type: PageOwner, id: UUID): Promise<UUID | null> {
  const { data, error } = await admin().from('page_documents').select('id').eq('owner_type', type).eq('owner_id', id).maybeSingle();
  if (error) fail('page', error);
  return (data?.id as UUID | undefined) ?? null;
}

export async function listVersions(type: PageOwner, id: UUID): Promise<PageVersion[]> {
  const doc = await docId(type, id);
  if (!doc) return [];
  const { data, error } = await admin().from('page_document_versions').select('id,revision,reason,saved_at').eq('document_id', doc).order('id', { ascending: false }).limit(50);
  if (error) fail('page versions', error);
  return (data ?? []) as PageVersion[];
}

export async function getVersion(type: PageOwner, id: UUID, version: number): Promise<PageBlock[]> {
  const doc = await docId(type, id);
  const { data, error } = doc ? await admin().from('page_document_versions').select('content').eq('document_id', doc).eq('id', version).maybeSingle() : { data: null, error: null };
  if (error) fail('page versions', error);
  if (!data) throw new Error('That version is gone.');
  return data.content as PageBlock[];
}

/** Keeps the version that was not chosen, so picking one side of a clash never throws the other away. */
export async function keepAside(type: PageOwner, id: UUID, revision: number, content: unknown): Promise<void> {
  const doc = await docId(type, id);
  if (!doc) throw new Error('This page no longer exists.');
  const { error } = await admin().from('page_document_versions').insert({ document_id: doc, revision, schema_version: PAGE_SCHEMA_VERSION, content: checkPage(content), reason: 'conflict' });
  if (error) fail('page versions', error);
}
