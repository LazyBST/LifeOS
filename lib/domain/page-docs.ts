import 'server-only';
import { admin } from '@/lib/supabase/admin';
import { getArea } from './areas';
import { getUiState, setUiState } from './uistate';
import { PAGE_SCHEMA_VERSION, checkPage, defaultPage, type PageBlock, type PageOwner } from '@/lib/page/doc';
import type { UUID } from '@/lib/types/db';

export type PageDoc = { owner_type: PageOwner; owner_id: UUID; content: PageBlock[]; schema_version: number; revision: number; updated_at: string };
export type SaveReason = 'edit' | 'reset' | 'restore' | 'conflict';
export const SAVE_REASONS: SaveReason[] = ['edit', 'reset', 'restore', 'conflict'];
export type PageVersion = { id: number; revision: number; reason: SaveReason; saved_at: string };

const COLS = 'owner_type,owner_id,content,schema_version,revision,updated_at';
type DbError = { message: string; code?: string };
function fail(what: string, e: DbError): never {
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

// ---- pages ------------------------------------------------------------------------

export async function getPage(type: PageOwner, id: UUID): Promise<PageDoc | null> {
  const { data, error } = await admin().from('page_documents').select(COLS).eq('owner_type', type).eq('owner_id', id).maybeSingle();
  if (error) fail('page', error);
  return (data as PageDoc | null) ?? null;
}

/** What each kind of owner starts with. Goals, projects and tasks get their entry when they get pages. */
async function startingPage(type: PageOwner, id: UUID): Promise<PageBlock[]> {
  if (type !== 'area') throw new Error('Only areas have pages for now.');
  if (!(await getArea(id))) throw new Error('No such area.');
  return defaultPage(id);
}

/** The page, made on first open. Two first opens at once make one page, and an existing page is never written to. */
export async function openPage(type: PageOwner, id: UUID): Promise<PageDoc> {
  const have = await getPage(type, id);
  if (have) return have;
  const content = await startingPage(type, id);
  const { error } = await admin().from('page_documents').upsert({ owner_type: type, owner_id: id, content, schema_version: PAGE_SCHEMA_VERSION }, { onConflict: 'owner_type,owner_id', ignoreDuplicates: true });
  if (error) fail('page', error);
  const made = await getPage(type, id);
  if (!made) throw new Error('Could not create the page.');
  return made;
}

export type SaveResult = { saved: true; page: PageDoc } | { saved: false; page: PageDoc };
/** Stores the page if it is still at `revision`; otherwise changes nothing and hands back the page as it is now. */
export async function savePage(o: { type: PageOwner; id: UUID; revision: number; content: unknown; reason?: SaveReason }): Promise<SaveResult> {
  const content = checkPage(o.content);
  const { data, error } = await admin().rpc('save_page_document', { p_owner_type: o.type, p_owner_id: o.id, p_revision: o.revision, p_schema_version: PAGE_SCHEMA_VERSION, p_content: content, p_reason: o.reason ?? 'edit' });
  if (error) fail('page', error);
  const row = ((data ?? []) as PageDoc[])[0];
  if (row) return { saved: true, page: row };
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
