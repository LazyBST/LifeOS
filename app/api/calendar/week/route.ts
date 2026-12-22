// GET /api/calendar/week?ws=YYYY-MM-DD: one week of the calendar. A plain request rather than a server action, because
// server actions (and page changes) queue behind each other in the browser: reading the calendar must never hold up a
// click on another page.
import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { weekData } from '@/lib/domain/calweek';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(req: NextRequest) {
  try {
    await requireUser();
    const ws = req.nextUrl.searchParams.get('ws') ?? '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ws)) return NextResponse.json({ ok: false, error: 'Bad week' }, { status: 400, headers: NO_STORE });
    return NextResponse.json({ ok: true, data: await weekData(ws) }, { headers: NO_STORE });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Failed';
    return NextResponse.json({ ok: false, error: msg === 'UNAUTHENTICATED' ? 'Please sign in again.' : msg }, { status: msg === 'UNAUTHENTICATED' ? 401 : 500, headers: NO_STORE });
  }
}
