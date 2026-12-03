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

export const notFound = () => new NextResponse(null, { status: 404 });

export async function respond(req: Request): Promise<NextResponse> {
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 }); }
  const list = Array.isArray(body) ? body : [body];
  const out = (await Promise.all(list.map((m) => handle((m ?? {}) as Parameters<typeof handle>[0])))).filter((r) => r !== null);
  if (!out.length) return new NextResponse(null, { status: 202 });
  return NextResponse.json(Array.isArray(body) ? out : out[0]);
}
