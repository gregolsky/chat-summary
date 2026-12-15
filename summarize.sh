#!/usr/bin/env bash
# Runs on the Pi host from chat-summary.timer: one Telegram message per group that has new messages.
# The cursor only moves after Telegram accepted the message, so a failed run is retried next time.
set -euo pipefail
export LC_ALL=C.UTF-8
export PATH="$HOME/.local/bin:$PATH"   # claude's installer puts it here; systemd's PATH doesn't include it
cd "$(dirname "$0")"

# One run at a time (timer vs. manual run would send duplicates).
exec 9>"${TMPDIR:-/tmp}/chat-summary.lock"
flock -n 9 || { echo "already running" >&2; exit 0; }

# Read only the values this script needs; .env is data, never sourced as shell.
envval() { sed -n "s/^$1=//p" .env | tail -n 1; }
TELEGRAM_BOT_TOKEN=$(envval TELEGRAM_BOT_TOKEN)
TELEGRAM_CHAT_ID=$(envval TELEGRAM_CHAT_ID)
NO_SUMMARY=$(envval NO_SUMMARY)   # comma-separated labels: still collected, never summarised
CLAUDE_CODE_OAUTH_TOKEN=$(envval CLAUDE_CODE_OAUTH_TOKEN)
# The API key lives in one file shared with other Pi jobs; the subscription token is only a fallback.
ANTHROPIC_API_KEY=$(sed -n 's/^ANTHROPIC_API_KEY=//p' "$HOME/.config/anthropic.env" 2>/dev/null | tail -n 1 || true)
# An API key, when set, wins: summaries are billed to it instead of the subscription.
if [ -n "$ANTHROPIC_API_KEY" ]; then cred="ANTHROPIC_API_KEY=$ANTHROPIC_API_KEY"
else cred="CLAUDE_CODE_OAUTH_TOKEN=$CLAUDE_CODE_OAUTH_TOKEN"; fi

telegram() {
  # Bot token goes through a curl config on stdin, so it never shows up in `ps`.
  printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$TELEGRAM_BOT_TOKEN" |
    curl -fsS --max-time 30 -K - -o /dev/null \
      --data-urlencode "chat_id=$TELEGRAM_CHAT_ID" --data-urlencode "text=$1"
}

workdir=$(mktemp -d)
on_exit() {
  local code=$?
  rm -rf "$workdir"
  [ "$code" = 0 ] || telegram "⚠️ chat-summary failed (exit $code), see: journalctl -u chat-summary" || true
}
trap on_exit EXIT

app() { docker compose exec -T app node cli.mjs "$@"; }

# claude gets only its own credential, no tools, no MCP servers, no settings files, an empty directory:
# its input is other people's messages.
summarise() {
  (cd "$workdir" && env -i HOME="$HOME" PATH="$PATH" LC_ALL=C.UTF-8 "$cred" \
    claude -p --model claude-haiku-5-5 --restricted --tools "" --strict-mcp-config --no-session-persistence --system-prompt "$prompt")
}

prompt=$(app prompt)
groups=$(app groups)   # labels are validated by the app: [a-z0-9-] only, safe to word-split
fail=0
for g in $groups; do
  case ",$NO_SUMMARY," in *",$g,"*) continue ;; esac
  max=$(app pending "$g")
  [ "$max" = 0 ] && continue
  if ! summary=$(app dump "$g" "$max" | summarise) || [ -z "$summary" ]; then
    echo "summary failed: $g" >&2; fail=1; continue
  fi
  if ! telegram "📋 $g"$'\n\n'"${summary:0:3900}"; then
    echo "telegram failed: $g" >&2; fail=1; continue
  fi
  app ack "$g" "$max" >/dev/null
done
exit "$fail"
