#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${1:-}" == '--publish' ]] || {
  printf '%s\n' 'This publishes Paperkit on dedicated HTTPS port 10000.' 'After reviewing the existing routes, run: bash deploy/funnel.sh --publish'
  exit 1
}
port=$(sed -n 's/^PROXY_PORT=\([0-9][0-9]*\)$/\1/p' .env)
[[ "$port" =~ ^[0-9]+$ ]] && ((port >= 1024 && port <= 65535)) || exit 1
curl --fail --silent --show-error "http://127.0.0.1:$port/paperkit/healthz"
code=$(curl --silent --output /dev/null --write-out '%{http_code}' "http://127.0.0.1:$port/paperkit/v1/documents")
[[ "$code" == 401 ]] || { echo "Authentication check failed: HTTP $code" >&2; exit 1; }
printf '\n%s\n' 'Current Funnel configuration:'
tailscale funnel status
# Serve and Funnel share the node configuration. Do not take over an occupied listener.
tailscale serve status --json | python3 -c '
import json, sys
config = json.load(sys.stdin) or {}
if "10000" in (config.get("TCP") or {}):
    sys.exit("Port 10000 already has a listener. Review tailscale serve status before publishing.")
'
printf '%s\n' 'Publishing a new HTTPS listener on port 10000.'
read -r -p 'Type PUBLISH to expose Paperkit on HTTPS port 10000: ' answer
[[ "$answer" == PUBLISH ]] || exit 1
umask 077
mkdir -p .cache/deploy
tailscale funnel status --json > ".cache/deploy/funnel-before-$(date -u +%Y%m%dT%H%M%SZ).json"
tailscale funnel --bg --https=10000 --set-path=/ "http://127.0.0.1:$port"
tailscale funnel status
printf '%s\n' 'Use the HTTPS URL above + /paperkit/healthz and /paperkit/v1/documents.'
