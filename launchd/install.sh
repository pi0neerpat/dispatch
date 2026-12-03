#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd -P)"
node_bin="$(command -v node)"
cwf_bin="$(command -v cwf)"
claude_bin="$(command -v claude)"
for binary in "$node_bin" "$cwf_bin" "$claude_bin"; do
  [[ "$binary" = /* && -x "$binary" ]] || { printf 'Not an absolute executable: %s\n' "$binary" >&2; exit 1; }
done
if [[ ! -f "$root/dashboard/dist/index.html" ]]; then
  printf 'Build the dashboard first: cd %q && yarn install && yarn build\n' "$root/dashboard" >&2
  exit 1
fi
label=com.dispatch.server
plist="$HOME/Library/LaunchAgents/$label.plist"
log="$HOME/Library/Logs/Dispatch/server.log"
mkdir -p "$(dirname "$plist")" "$(dirname "$log")"
port="$("$node_bin" "$root/launchd/render.mjs" "$root" "$node_bin" "$cwf_bin" "$claude_bin" "$log" "$plist")"
/usr/bin/plutil -lint "$plist"
if launchctl print "gui/$UID/$label" >/dev/null 2>&1; then
  launchctl bootout "gui/$UID/$label"
fi
launchctl bootstrap "gui/$UID" "$plist"
printf 'http://127.0.0.1:%s\n' "$port"
