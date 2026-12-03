// POST /api/mcp/<MCP_SECRET> — the same connector with the secret in the address, for tools that cannot send a header.
import { type NextRequest } from 'next/server';
import { notFound, respond, secretMatches } from '@/lib/mcp/http';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, ctx: { params: Promise<{ key: string }> }) {
  if (!secretMatches((await ctx.params).key)) return notFound();
  return respond(req);
}

export async function GET() { return notFound(); }
export const DELETE = GET;
