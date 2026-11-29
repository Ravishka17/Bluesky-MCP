#!/bin/bash
# Bluesky MCP Server - MCP 2026-07-28 (stateless) endpoint tests
#
# Usage:
#   SERVER_URL=https://your-app.example.com \
#   BLUESKY_CREDENTIALS="yourname.bsky.social:app-password" \
#   ./test_mcp_2026.sh
#
# BLUESKY_CREDENTIALS is needed because /mcp answers 401 without credentials
# (unless ALLOW_ANONYMOUS_MCP=true).

SERVER_URL="${SERVER_URL:-http://localhost:3000}"
MCP_ENDPOINT="${SERVER_URL}/mcp"
VERSION="2026-07-28"
META="\"_meta\":{\"io.modelcontextprotocol/protocolVersion\":\"$VERSION\",\"io.modelcontextprotocol/clientInfo\":{\"name\":\"test\",\"version\":\"1.0.0\"},\"io.modelcontextprotocol/clientCapabilities\":{}}"

GREEN='\033[0;32m'
RED='\033[0;31m'
NC='\033[0m'

AUTH=()
if [ -n "$BLUESKY_CREDENTIALS" ]; then
  AUTH=(-H "X-BLUESKY-CREDENTIALS: $BLUESKY_CREDENTIALS")
fi

failures=0

# post <name> <expected HTTP status> <expected substring> <Mcp-Method> <Mcp-Name or ""> <body> [version header]
post() {
  local name="$1" status="$2" needle="$3" method="$4" mname="$5" body="$6" vheader="${7:-$VERSION}"
  local headers=(-H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -H "MCP-Protocol-Version: $vheader")
  [ -n "$method" ] && headers+=(-H "Mcp-Method: $method")
  [ -n "$mname" ] && headers+=(-H "Mcp-Name: $mname")

  local out
  out=$(curl -s -w "\n%{http_code}" -X POST "$MCP_ENDPOINT" "${AUTH[@]}" "${headers[@]}" -d "$body")
  local code="${out##*$'\n'}"
  local text="${out%$'\n'*}"

  echo -n "$name... "
  if [ "$code" = "$status" ] && echo "$text" | grep -q "$needle"; then
    echo -e "${GREEN}OK${NC}"
  else
    echo -e "${RED}FAILED${NC} (HTTP $code)"
    echo "  $text"
    failures=$((failures + 1))
  fi
}

echo "Testing $MCP_ENDPOINT (protocol $VERSION)"
echo ""

post "server/discover" 200 '"supportedVersions"' "server/discover" "" \
  "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"server/discover\",\"params\":{$META}}"

post "tools/list (resultType + ttlMs)" 200 '"ttlMs"' "tools/list" "" \
  "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\",\"params\":{$META}}"

post "tools/call test_connectivity" 200 '"resultType":"complete"' "tools/call" "test_connectivity" \
  "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":{\"name\":\"test_connectivity\",\"arguments\":{},$META}}"

post "prompts/list" 200 '"prompts"' "prompts/list" "" \
  "{\"jsonrpc\":\"2.0\",\"id\":4,\"method\":\"prompts/list\",\"params\":{$META}}"

post "resources/list" 200 '"resources"' "resources/list" "" \
  "{\"jsonrpc\":\"2.0\",\"id\":5,\"method\":\"resources/list\",\"params\":{$META}}"

echo ""
echo "Negative tests"

post "Mcp-Method mismatch -> -32020" 400 '-32020' "tools/call" "" \
  "{\"jsonrpc\":\"2.0\",\"id\":6,\"method\":\"tools/list\",\"params\":{$META}}"

post "Mcp-Name mismatch -> -32020" 400 '-32020' "tools/call" "wrong_name" \
  "{\"jsonrpc\":\"2.0\",\"id\":7,\"method\":\"tools/call\",\"params\":{\"name\":\"test_connectivity\",\"arguments\":{},$META}}"

post "Unsupported version -> -32022" 400 '-32022' "tools/list" "" \
  "{\"jsonrpc\":\"2.0\",\"id\":8,\"method\":\"tools/list\",\"params\":{\"_meta\":{\"io.modelcontextprotocol/protocolVersion\":\"2099-01-01\",\"io.modelcontextprotocol/clientCapabilities\":{}}}}" \
  "2099-01-01"

post "Missing clientCapabilities -> -32602" 400 '-32602' "tools/list" "" \
  "{\"jsonrpc\":\"2.0\",\"id\":9,\"method\":\"tools/list\",\"params\":{\"_meta\":{\"io.modelcontextprotocol/protocolVersion\":\"$VERSION\"}}}"

post "Unknown method -> 404 / -32601" 404 '-32601' "nope/nothing" "" \
  "{\"jsonrpc\":\"2.0\",\"id\":10,\"method\":\"nope/nothing\",\"params\":{$META}}"

echo -n "GET with Accept: text/event-stream -> 405... "
code=$(curl -s -o /dev/null -w "%{http_code}" "${AUTH[@]}" -H "Accept: text/event-stream" "$MCP_ENDPOINT")
if [ "$code" = "405" ]; then echo -e "${GREEN}OK${NC}"; else echo -e "${RED}FAILED${NC} (HTTP $code)"; failures=$((failures + 1)); fi

echo -n "DELETE -> 405... "
code=$(curl -s -o /dev/null -w "%{http_code}" -X DELETE "${AUTH[@]}" "$MCP_ENDPOINT")
if [ "$code" = "405" ]; then echo -e "${GREEN}OK${NC}"; else echo -e "${RED}FAILED${NC} (HTTP $code)"; failures=$((failures + 1)); fi

echo ""
if [ $failures -eq 0 ]; then
  echo -e "${GREEN}All tests passed!${NC}"
  exit 0
else
  echo -e "${RED}$failures test(s) failed${NC}"
  exit 1
fi
