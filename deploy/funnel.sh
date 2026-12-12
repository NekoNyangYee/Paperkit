#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${1:-}" == '--publish' ]] || {
  printf '%s\n' 'This publishes Paperkit on HTTPS port 443.' 'After reviewing the existing routes, run: bash deploy/funnel.sh --publish'
  exit 1
}
port=$(sed -n 's/^PROXY_PORT=\([0-9][0-9]*\)$/\1/p' .env)
[[ "$port" =~ ^[0-9]+$ ]] && ((port >= 1024 && port <= 65535)) || exit 1
curl --fail --silent --show-error "http://127.0.0.1:$port/paperkit/healthz"
code=$(curl --silent --output /dev/null --write-out '%{http_code}' "http://127.0.0.1:$port/paperkit/v1/documents")
[[ "$code" == 401 ]] || { echo "Authentication check failed: HTTP $code" >&2; exit 1; }
funnel_node() {
  docker exec paperkit-funnel tailscale "$@"
}
funnel_node status --json | python3 -c '
import json, sys
status = json.load(sys.stdin)
if status.get("BackendState") != "Running" or (status.get("Self") or {}).get("DNSName") != "paperkit.tail969319.ts.net.":
    sys.exit("Register paperkit-funnel in the production tailnet first.")
'
printf '\n%s\n' 'Current Funnel configuration:'
funnel_node funnel status
# Serve and Funnel share the node configuration. Do not take over an occupied listener.
funnel_node serve status --json | python3 -c '
import json, sys
config = json.load(sys.stdin) or {}
if "443" in (config.get("TCP") or {}):
    sys.exit("Port 443 already has a listener. Review tailscale serve status before publishing.")
'
printf '%s\n' 'Publishing a new HTTPS listener on port 443.'
read -r -p 'Type PUBLISH to expose Paperkit on HTTPS port 443: ' answer
[[ "$answer" == PUBLISH ]] || exit 1
umask 077
mkdir -p .cache/deploy
funnel_node funnel status --json > ".cache/deploy/funnel-before-$(date -u +%Y%m%dT%H%M%SZ).json"
funnel_node funnel --bg --https=443 --set-path=/ http://proxy:8080
funnel_node funnel status
printf '%s\n' 'Use the HTTPS URL above + /paperkit/healthz and /paperkit/v1/documents.'
