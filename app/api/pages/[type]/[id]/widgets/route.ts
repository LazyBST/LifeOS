// GET: the live data for every widget on a page, in one answer.
import type { NextRequest } from 'next/server';
import { areaWidgets } from '@/lib/domain/area-widgets';
import { answer, type PageParams } from '@/lib/page/route';

export const dynamic = 'force-dynamic';

export const GET = (_req: NextRequest, ctx: PageParams) => answer(ctx, (type, id) => {
  if (type !== 'area') throw new Error('Only areas have pages for now.');
  return areaWidgets(id);
});
