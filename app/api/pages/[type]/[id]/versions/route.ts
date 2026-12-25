// GET: the earlier versions, or one of them with ?v=<id>. POST: keep the version that was not chosen in a clash.
import type { NextRequest } from 'next/server';
import { getVersion, keepAside, listVersions } from '@/lib/domain/page-docs';
import { answer, type PageParams } from '@/lib/page/route';

export const dynamic = 'force-dynamic';

export const GET = (req: NextRequest, ctx: PageParams) => answer<unknown>(ctx, (type, id) => {
  const v = Number(req.nextUrl.searchParams.get('v'));
  return v ? getVersion(type, id, v) : listVersions(type, id);
});

export const POST = (req: NextRequest, ctx: PageParams) => answer(ctx, async (type, id) => {
  const body = (await req.json()) as { revision?: unknown; content?: unknown };
  await keepAside(type, id, Number(body.revision) || 0, body.content);
  return null;
});
