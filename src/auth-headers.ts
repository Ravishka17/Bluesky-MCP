/**
 * Shared Bluesky credential extraction from HTTP request headers.
 * Used by app/mcp/route.ts (401 gating) and by the MCP handler factory, which
 * receives the inbound Request for every call.
 */

import { credentialsFromAccessToken, isSealedAccessToken } from './oauth';

export interface ExtractedCredentials {
  identifier?: string;
  password?: string;
  invalidToken?: boolean;
}

/**
 * Parse credentials from a "identifier:password" combined string.
 * Splits on the FIRST colon only, so passwords containing colons are safe.
 */
export function parseCombined(value: string): { identifier: string; password: string } | null {
  const colonIndex = value.indexOf(':');
  if (colonIndex === -1) return null;
  const identifier = value.substring(0, colonIndex).trim();
  const password = value.substring(colonIndex + 1).trim();
  if (!identifier || !password) return null;
  return { identifier, password };
}

/**
 * Extract Bluesky credentials from request headers using one of four methods:
 *
 * Method 1 - Two separate headers (HuggingChat, curl):
 *   X-BLUESKY-IDENTIFIER: handle.bsky.social
 *   X-BLUESKY-PASSWORD: your-app-password
 *
 * Method 2 - Single combined header (Vibe, custom clients):
 *   X-BLUESKY-CREDENTIALS: handle.bsky.social:your-app-password
 *
 * Method 3 - Authorization Bearer with combined credentials (MCP Playground):
 *   Authorization: Bearer handle.bsky.social:your-app-password
 *
 * Method 4 - OAuth 2.1 access token issued by /token (Claude custom connector):
 *   Authorization: Bearer bmcp_at_...
 *   If the token is invalid or expired, invalidToken is set so the caller can
 *   answer with 401 and trigger a refresh / re-authorization.
 */
export function extractCredentials(headers: Headers): ExtractedCredentials {
  // Method 1: two explicit headers (highest priority)
  const identifier = headers.get('x-bluesky-identifier') ?? undefined;
  const password = headers.get('x-bluesky-password') ?? undefined;
  if (identifier && password) {
    return { identifier, password };
  }

  // Method 2: single combined header
  const combined = headers.get('x-bluesky-credentials');
  if (combined) {
    const parsed = parseCombined(combined);
    if (parsed) return parsed;
  }

  // Methods 3 + 4: Authorization: Bearer ...
  const authHeader = headers.get('authorization');
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.substring(7).trim();

    // Method 4: OAuth access token
    if (isSealedAccessToken(token)) {
      const login = credentialsFromAccessToken(token);
      if (login) return login;
      return { invalidToken: true };
    }

    // Method 3: legacy handle:password
    const parsed = parseCombined(token);
    if (parsed) return parsed;
  }

  return {};
}
