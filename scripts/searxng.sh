#!/usr/bin/env bash
# Web search without a key: downloads SearXNG, runs it in the background for this computer only, and lets OpenCode use it. Run it again to update it.
#   scripts/searxng.sh             download, start, connect            SEARXNG_PORT=8899 chooses the port (default 8888, or the next free one)
#   scripts/searxng.sh --dry-run   shows what it would do
#   scripts/searxng.sh --remove    stops it and disconnects it; its settings folder stays
# Needs podman or docker. The search engines behind it may still refuse for a while when many searches come at once.
set -euo pipefail
CONF="${XDG_CONFIG_HOME:-$HOME/.config}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
SETTINGS="$CONF/searxng" CACHE="${XDG_DATA_HOME:-$HOME/.local/share}/searxng" UNIT="$CONF/containers/systemd/searxng.container"
# A fixed release, so a setup today and one next month run the same server. To move on, pick a newer tag from
# https://hub.docker.com/r/searxng/searxng/tags and run scripts/searxng.sh again.
IMAGE=docker.io/searxng/searxng:2026.12.25-06c57d66c NAME=searxng
OC="$HOME/.opencode/bin/opencode"
[ -x "$OC" ] || OC="$(command -v opencode || true)"
have() { command -v "$1" >/dev/null 2>&1; }
# Read whole first: under pipefail, grep -q stopping early makes curl fail with 23 and the check fail falsely.
answers() { local body; body="$(curl -fsS -m 15 "http://127.0.0.1:$1/search?q=opencode&format=json" 2>/dev/null)" && [[ "$body" == *'"results"'* ]]; }
healthy() { curl -fsS -m 2 -o /dev/null "http://127.0.0.1:$1/healthz" 2>/dev/null; }
busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
user_units() { have systemctl && systemctl --user show-environment >/dev/null 2>&1; }

if have podman && user_units; then ENGINE=podman WAY=unit
elif have docker && docker info >/dev/null 2>&1; then ENGINE=docker WAY=run
elif have podman; then ENGINE=podman WAY=run
elif have docker; then
  echo "Docker is installed, but you can't use it: its service is stopped, or you are not in the docker group (sudo usermod -aG docker \$USER, then sign in again). Or install podman with your package manager. Then run this again." >&2
  exit 1
else echo "SearXNG needs podman or docker. Install podman with your package manager, then run this again." >&2; exit 1; fi

case "${1:-}" in
  "") ;;
  --dry-run)
    echo "    $ENGINE pull $IMAGE, settings in $SETTINGS, started $([ "$WAY" = unit ] && echo "by $UNIT" || echo "with $ENGINE run"), then opencode service set env SEARXNG_URL"
    exit 0 ;;
  --remove)
    if [ -f "$UNIT" ]; then systemctl --user stop searxng 2>/dev/null || true; rm -f "$UNIT"; systemctl --user daemon-reload
    else "$ENGINE" rm -f "$NAME" >/dev/null 2>&1 || true; fi
    [ -z "$OC" ] || { "$OC" service unset env SEARXNG_URL; "$OC" service restart; } >/dev/null 2>&1 || true
    echo "SearXNG is stopped. If your opencode.json holds \"websearch\": { \"provider\": \"searxng\" }, remove that line. Settings are still in $SETTINGS."
    exit 0 ;;
  -h | --help) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) echo "unknown option: $1 (see --help)" >&2; exit 2 ;;
esac

EXISTS=0
PORT="${SEARXNG_PORT:-}"
if [ "$WAY" = unit ] && [ -f "$UNIT" ]; then
  EXISTS=1
  OLD="$(sed -n 's/^PublishPort=127\.0\.0\.1:\([0-9]*\):8080$/\1/p' "$UNIT")"
elif "$ENGINE" container inspect "$NAME" >/dev/null 2>&1; then
  EXISTS=1
  OLD="$("$ENGINE" port "$NAME" 8080 2>/dev/null | sed -n 's/^127\.0\.0\.1:\([0-9]*\)$/\1/p' | head -n 1)"
  [ "$("$ENGINE" container inspect -f '{{ index .Config.Labels "opencode" }}' "$NAME")" = searxng ] || [ -f "$UNIT" ] ||
    { echo "A container called $NAME is there already and is not from this script. Set SEARXNG_URL to its address yourself: opencode service set env SEARXNG_URL <address>" >&2; exit 1; }
fi
[ "$EXISTS" = 0 ] || PORT="${OLD:-${PORT:-8888}}"
if [ -z "$PORT" ]; then PORT=8888; while busy "$PORT"; do PORT=$((PORT + 1)); done
elif [ "$EXISTS" = 0 ] && busy "$PORT"; then echo "Port $PORT is taken; choose another with SEARXNG_PORT" >&2; exit 1; fi

echo "Downloading SearXNG (about 100 MB the first time)"
"$ENGINE" pull -q "$IMAGE" >/dev/null
(umask 077 && mkdir -p "$SETTINGS" "$CACHE")
if [ ! -e "$SETTINGS/settings.yml" ]; then
  (umask 077 && cat >"$SETTINGS/settings.yml" <<E
use_default_settings: true
server:
  secret_key: "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  limiter: false
  public_instance: false
search:
  formats:
    - html
    - json
E
  )
fi

if [ "$WAY" = unit ]; then
  mkdir -p "$(dirname "$UNIT")"
  [ -f "$UNIT" ] || cat >"$UNIT" <<E
[Unit]
Description=SearXNG web search, this computer only

[Container]
ContainerName=$NAME
Image=$IMAGE
PublishPort=127.0.0.1:$PORT:8080
UserNS=keep-id:uid=977,gid=977
Volume=$SETTINGS:/etc/searxng
Volume=$CACHE:/var/cache/searxng

[Service]
Restart=always
MemoryMax=1G

[Install]
WantedBy=default.target
E
  systemctl --user daemon-reload
  systemctl --user restart searxng
else
  [ "$EXISTS" = 0 ] || "$ENGINE" rm -f "$NAME" >/dev/null
  # The container runs as you, so it can read the settings file that nobody else may.
  AS=(--user "$(id -u):$(id -g)")
  [ "$ENGINE" = docker ] || AS=(--userns "keep-id:uid=977,gid=977")
  "$ENGINE" run -d --name "$NAME" --label opencode=searxng --restart unless-stopped --memory 1g "${AS[@]}" \
    -p "127.0.0.1:$PORT:8080" -v "$SETTINGS:/etc/searxng:z" -v "$CACHE:/var/cache/searxng:z" "$IMAGE" >/dev/null
fi
for _ in $(seq 60); do healthy "$PORT" && break; sleep 1; done
answers "$PORT" || { echo "SearXNG did not answer on port $PORT. Look at: $ENGINE logs $NAME" >&2; exit 1; }
echo "SearXNG answers at http://127.0.0.1:$PORT"

[ -n "$OC" ] || { echo "OpenCode is not installed yet. Afterwards run this again to connect it."; exit 0; }
CONFIG="$CONF/opencode/opencode.json"
[ -e "$CONFIG" ] || [ ! -e "$CONFIG"c ] || CONFIG="$CONFIG"c
(cd "$HERE/packages/cli" && CONFIG="$CONFIG" bun -e '
import { applyEdits, modify, parse } from "jsonc-parser"
const file = Bun.file(process.env.CONFIG)
const text = (await file.exists()) ? await file.text() : "{}\n"
const problems = []
const now = parse(text, problems, { allowTrailingComma: true })
if (problems.length > 0) console.log(`${process.env.CONFIG} could not be read; add "websearch": { "provider": "searxng" } yourself`)
else if (now?.websearch !== undefined) console.log(`Web search in your settings stays as it is: ${JSON.stringify(now.websearch)}`)
else {
  await Bun.write(process.env.CONFIG, applyEdits(text, modify(text, ["websearch"], { provider: "searxng" }, { formattingOptions: { insertSpaces: true, tabSize: 2 } })))
  console.log("OpenCode now searches with SearXNG")
}')
if [ "$("$OC" service get env SEARXNG_URL 2>/dev/null | tr -d '"')" != "http://127.0.0.1:$PORT" ]; then
  "$OC" service set env SEARXNG_URL "http://127.0.0.1:$PORT"
  "$OC" service restart >/dev/null
fi
