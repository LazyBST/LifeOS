// GET: the live data for every widget on a page, in one answer.
import type { NextRequest } from 'next/server';
import { pageWidgets } from '@/lib/domain/area-widgets';
import { answer, type PageParams } from '@/lib/page/route';

export const dynamic = 'force-dynamic';

export const GET = (_req: NextRequest, ctx: PageParams) => answer(ctx, pageWidgets);
