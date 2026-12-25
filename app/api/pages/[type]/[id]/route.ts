// GET: the page, made on first open. PUT: save it, or learn that it changed elsewhere. Plain requests rather than server
// actions, because those queue behind page changes, and because the last save has to go out while the page is being closed.
import type { NextRequest } from 'next/server';
import { SAVE_REASONS, openPage, savePage, type SaveReason } from '@/lib/domain/page-docs';
import { answer, type PageParams } from '@/lib/page/route';

export const dynamic = 'force-dynamic';

export const GET = (_req: NextRequest, ctx: PageParams) => answer(ctx, openPage);

export const PUT = (req: NextRequest, ctx: PageParams) => answer(ctx, async (type, id) => {
  const body = (await req.json()) as { revision?: unknown; content?: unknown; reason?: unknown };
  if (typeof body.revision !== 'number' || !Number.isInteger(body.revision)) throw new Error('Bad revision.');
  const reason = SAVE_REASONS.includes(body.reason as SaveReason) ? (body.reason as SaveReason) : 'edit';
  return savePage({ type, id, revision: body.revision, content: body.content, reason });
});
