import { NextRequest, NextResponse } from 'next/server';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createMCPServer, SERVER_VERSION } from '@/mcp-server';
import { extractCredentials } from '@/auth-headers';
import { CORS_HEADERS, unauthorizedResponse } from '@/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * One handler serves every client:
 *  - MCP 2026-07-28 clients (stateless, no initialize, per-request _meta), and
 *  - 2025-era clients that open with `initialize` (served statelessly from the
 *    same factory; this is createMcpHandler's default `legacy: 'stateless'`).
 *
 * The factory runs once per HTTP request. It receives the inbound Request, so
 * the caller's Bluesky credentials are read from that request's headers and
 * closed over for exactly that request - nothing is stored between requests.
 */
const handler = createMcpHandler(ctx => {
  const { identifier, password } = extractCredentials(ctx.requestInfo?.headers ?? new Headers());
  return createMCPServer({ identifier, password });
});

/**
 * Add CORS headers to any Response (including streamed ones).
 * The body is passed through untouched so SSE streaming keeps working.
 */
function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers
  });
}

/**
 * When true, requests without any credentials are allowed through so public
 * (no-auth) tools keep working. Default is false because OAuth clients such as
 * Claude need a 401 response to discover the OAuth flow.
 */
function allowAnonymous(): boolean {
  return process.env.ALLOW_ANONYMOUS_MCP === 'true';
}

/**
 * DNS-rebinding protection required by the Streamable HTTP transport (the SDK
 * handler validates no Host/Origin itself): when an Origin header is present
 * and MCP_ALLOWED_ORIGINS (comma-separated) is configured, any other origin
 * gets a 403. When MCP_ALLOWED_ORIGINS is unset, all origins are accepted
 * (this is a public, bearer-protected remote endpoint, and browser clients
 * such as MCP Playground need it).
 */
function checkOrigin(req: NextRequest): Response | null {
  const origin = req.headers.get('origin');
  if (!origin) return null;

  const allowed = (process.env.MCP_ALLOWED_ORIGINS || '')
    .split(',')
    .map(entry => entry.trim())
    .filter(entry => entry.length > 0);

  if (allowed.length === 0 || allowed.includes('*') || allowed.includes(origin)) {
    return null;
  }

  return withCors(
    NextResponse.json(
      {
        jsonrpc: '2.0',
        error: { code: -32600, message: 'Origin not allowed' },
        id: null
      },
      { status: 403 }
    )
  );
}

export async function POST(req: NextRequest) {
  try {
    const originError = checkOrigin(req);
    if (originError) return originError;

    const { identifier, password, invalidToken } = extractCredentials(req.headers);

    if (invalidToken) {
      return unauthorizedResponse(req, 'invalid_token', 'The access token is invalid or has expired');
    }

    if ((!identifier || !password) && !allowAnonymous()) {
      return unauthorizedResponse(req);
    }

    // The SDK validates protocol headers, _meta, versions and dispatches.
    return withCors(await handler.fetch(req));
  } catch (error) {
    console.error('MCP POST error:', error);
    return withCors(
      NextResponse.json(
        {
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: error instanceof Error ? error.message : String(error)
          },
          id: null
        },
        { status: 500 }
      )
    );
  }
}

/**
 * The 2026-07-28 transport has no standalone GET stream. Clients that ask for
 * one (Accept: text/event-stream) get 405; a plain GET returns a small status
 * document that is handy for checking a deployment in a browser or with curl.
 */
export async function GET(req: NextRequest) {
  const accept = req.headers.get('accept') ?? '';
  if (accept.includes('text/event-stream')) {
    return withCors(new Response(null, { status: 405, headers: { Allow: 'POST, OPTIONS' } }));
  }

  return withCors(
    NextResponse.json({
      status: 'MCP endpoint active',
      version: SERVER_VERSION,
      transport: 'Streamable HTTP (POST only, stateless)',
      protocolVersions: ['2026-07-28'],
      legacyClients: 'Clients that send an initialize request are still served (2025-era revisions)',
      auth: {
        methods: [
          'OAuth 2.1 (Claude custom connector): discovery at /.well-known/oauth-authorization-server',
          'Two headers: X-BLUESKY-IDENTIFIER + X-BLUESKY-PASSWORD',
          'Single header: X-BLUESKY-CREDENTIALS: handle:password',
          'Bearer token: Authorization: Bearer handle:password'
        ]
      }
    })
  );
}

/**
 * Sessions were removed in 2026-07-28, so there is nothing to terminate.
 */
export async function DELETE() {
  return withCors(new Response(null, { status: 405, headers: { Allow: 'POST, OPTIONS' } }));
}

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS
  });
}
