import 'server-only';
import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { PAGE_OWNERS, type PageOwner } from './doc';

export type PageParams = { params: Promise<{ type: string; id: string }> };
const NO_STORE = { 'Cache-Control': 'no-store' };

/** Signs in, checks the address, and answers { ok, data } like the rest of the app. */
export async function answer<T>(ctx: PageParams, fn: (type: PageOwner, id: string) => Promise<T>): Promise<NextResponse> {
  try {
    await requireUser();
    const { type, id } = await ctx.params;
    if (!PAGE_OWNERS.includes(type as PageOwner) || !/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ ok: false, error: 'No such page.' }, { status: 404, headers: NO_STORE });
    return NextResponse.json({ ok: true, data: await fn(type as PageOwner, id) }, { headers: NO_STORE });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Failed';
    return NextResponse.json({ ok: false, error: msg === 'UNAUTHENTICATED' ? 'Please sign in again.' : msg }, { status: msg === 'UNAUTHENTICATED' ? 401 : 500, headers: NO_STORE });
  }
}
