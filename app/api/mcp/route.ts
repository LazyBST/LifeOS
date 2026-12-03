// POST /api/mcp — the connector endpoint for a Claude chat. The caller proves itself with the secret MCP_SECRET, sent as
// "Authorization: Bearer <secret>" (or "X-API-Key"). With MCP_SECRET unset or short, the endpoint does not exist.
import { type NextRequest } from 'next/server';
import { headerSecret, notFound, respond, secretMatches } from '@/lib/mcp/http';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!secretMatches(headerSecret(req))) return notFound();
  return respond(req);
}

export async function GET() { return notFound(); }
export const DELETE = GET;
