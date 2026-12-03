// The HTTP side of the connector, shared by the header-signed address (/api/mcp) and the secret-in-the-address one (/api/mcp/<secret>).
import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { handle } from '@/lib/mcp/server';

export function secretMatches(given: string | null | undefined): boolean {
  const secret = process.env.MCP_SECRET?.trim();
  if (!secret || secret.length < 32 || !given) return false;
  const a = Buffer.from(given), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The secret sent as "Authorization: Bearer <secret>" or "X-API-Key: <secret>". */
export function headerSecret(req: Request): string | null {
  const auth = req.headers.get('authorization');
  const bearer = auth && /^Bearer\s+(.+)$/i.exec(auth)?.[1];
  return (bearer || req.headers.get('x-api-key') || null)?.trim() ?? null;
}

/** At most this many calls per minute through the connector (per server instance): a loop or a leaked key cannot hammer the app. */
const LIMIT = 90;
let windowStart = 0, used = 0;
export function overLimit(now = Date.now()): boolean {
  if (now - windowStart >= 60_000) { windowStart = now; used = 0; }
  return ++used > LIMIT;
}
export const resetLimit = () => { windowStart = 0; used = 0; };

export const notFound = () => new NextResponse(null, { status: 404 });

export async function respond(req: Request): Promise<NextResponse> {
  if (overLimit()) return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Too many requests. Wait a minute and try again.' } }, { status: 429, headers: { 'Retry-After': '60' } });
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 }); }
  const list = Array.isArray(body) ? body : [body];
  const out = (await Promise.all(list.map((m) => handle((m ?? {}) as Parameters<typeof handle>[0])))).filter((r) => r !== null);
  if (!out.length) return new NextResponse(null, { status: 202 });
  return NextResponse.json(Array.isArray(body) ? out : out[0]);
}
