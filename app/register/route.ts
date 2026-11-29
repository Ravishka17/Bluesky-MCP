/**
 * RFC 7591 - Dynamic Client Registration
 *
 * DEPRECATED in MCP 2026-07-28 in favour of Client ID Metadata Documents
 * (the client_id is an https:// URL that hosts the client's metadata; see
 * src/oauth.ts). This endpoint stays for clients that have not migrated yet.
 *
 * POST /register
 *   { "redirect_uris": ["https://claude.ai/api/mcp/auth_callback"],
 *     "client_name": "Claude",
 *     "application_type": "web" }
 *
 * Stateless: the returned client_id is an encrypted blob that carries the
 * registered redirect URIs, so nothing has to be stored on the server.
 *
 * application_type ("web" | "native") follows OpenID Connect rules: "web"
 * clients may only use https:// redirect URIs, "native" clients may also use
 * loopback http:// URIs. If omitted it is inferred from the redirect URIs.
 */

import {
  CORS_HEADERS,
  createClientId,
  isLoopbackUrl,
  isOAuthConfigured,
  isRegistrableRedirectUri,
  jsonResponse,
  oauthError
} from '@/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!isOAuthConfigured()) {
    return oauthError('server_error', 'OAUTH_SECRET is not configured on the server.', 500);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return oauthError('invalid_client_metadata', 'The request body must be JSON.');
  }

  const uris = body.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10) {
    return oauthError('invalid_redirect_uri', 'redirect_uris must be an array with 1 to 10 entries.');
  }

  const redirectUris: string[] = [];
  for (const uri of uris) {
    if (typeof uri !== 'string' || !isRegistrableRedirectUri(uri)) {
      return oauthError(
        'invalid_redirect_uri',
        'Each redirect URI must be https:// (or a loopback http:// URL) and must not contain a fragment.'
      );
    }
    redirectUris.push(uri);
  }

  const hasLoopback = redirectUris.some(uri => isLoopbackUrl(new URL(uri)));

  let applicationType: 'web' | 'native';
  if (body.application_type === undefined) {
    applicationType = hasLoopback ? 'native' : 'web';
  } else if (body.application_type === 'web' || body.application_type === 'native') {
    applicationType = body.application_type;
  } else {
    return oauthError('invalid_client_metadata', 'application_type must be "web" or "native".');
  }

  if (applicationType === 'web' && hasLoopback) {
    return oauthError(
      'invalid_redirect_uri',
      'Clients with application_type "web" must use https:// redirect URIs. Use "native" for loopback URLs.'
    );
  }

  const clientName =
    typeof body.client_name === 'string' ? body.client_name.trim().slice(0, 100) : undefined;

  const clientId = createClientId(redirectUris, clientName || undefined);

  return jsonResponse(
    {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: clientName || undefined,
      redirect_uris: redirectUris,
      application_type: applicationType,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none'
    },
    201
  );
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
