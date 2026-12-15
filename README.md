# chat-summary

WhatsApp/Messenger notifications from chosen parents' groups → Tasker → Cloudflare Tunnel (behind a WAF rule) →
a small Node app on the Pi → SQLite (14 days). At 18:00 and 20:00 the Pi summarises each group's new messages
with `claude -p`, reading the earlier 14 days as context, and sends one Telegram message per group.

```
Tasker ──HTTPS + X-Chatsum-Key + bearer──► Cloudflare (WAF rule) ──tunnel──► cloudflared ─► app (no ports, no internet)
                                                                                            │ SQLite in a Docker volume
summarize.sh (systemd timer) ── docker compose exec app node cli.mjs … ── claude -p (no tools) ── Telegram
```

No npm dependencies: `node:http`, `node:sqlite`, `node:crypto`. Images and actions are pinned by digest/SHA and
kept current by Dependabot.

Layout: `store.mjs` (the only module with SQL) · `config.mjs` (group labels) · `prompt.mjs` (system prompt +
formatting of untrusted text) · `server.mjs` (HTTP boundary) · `cli.mjs` (commands for `summarize.sh`).
Tests: `node --test app/test.mjs` (Node ≥ 24.2, for `import.meta.main`).

## Cloudflare (once)

1. Create a tunnel (cloudflared). Put its token straight into `.env` on the Pi as `TUNNEL_TOKEN` (never paste it
   anywhere else). Route: `chats.gregolsky.pl` → `http://app:8080`.
2. gregolsky.pl → Security → WAF → Custom rules → Create rule, action **Block**, expression (secret from
   `openssl rand -hex 32`, the same value goes into Tasker as `%CHATSUM_KEY`):
   ```
   (http.host eq "chats.gregolsky.pl" and not any(http.request.headers["x-chatsum-key"][*] eq "<secret>"))
   ```
   Requests without the key are dropped at Cloudflare and never reach the Pi. (Cloudflare Access with a service
   token would be the stronger option, but needs a Zero Trust signup with a payment card.)

## Pi (once)

```sh
git clone https://github.com/<you>/chat-summary.git ~/chat-summary && cd ~/chat-summary
cp .env.example .env && chmod 600 .env && $EDITOR .env
docker compose up -d --build
curl -fsSL https://claude.ai/install.sh | bash   # then: claude setup-token → CLAUDE_CODE_OAUTH_TOKEN in .env, or better ANTHROPIC_API_KEY in ~/.config/anthropic.env
sudo cp systemd/chat-summary.* /etc/systemd/system/ && sudo systemctl daemon-reload
sudo systemctl enable --now chat-summary.timer
./summarize.sh                                   # manual run
```

Deploy: add to `/etc/ntfy/client.yml` under `subscribe:` and `sudo systemctl restart ntfy-client`:

```yaml
  - topic: <random topic, same as the NTFY_TOPIC repo secret>
    command: 'flock -n /tmp/chat-summary-deploy.lock sh -c "cd /home/gregolsky/chat-summary && git fetch -q origin main && git reset -q --hard origin/main && docker compose up -d --build --remove-orphans"'
```

The command ignores the message, so a leaked topic can only trigger a redeploy of `main`, and `flock` drops
overlapping triggers. **Whoever can push to `main` controls the Pi as root**: the deploy runs as a `docker`-group
user and `compose.yml` decides container privileges. Keep 2FA on the GitHub account, protect `main` (no force
pushes, PRs required) and review Dependabot PRs before merging.
Changes to `systemd/` need the `cp` + `daemon-reload` step again.

`summarize.sh` sends a ⚠️ Telegram message when a run fails; details are in `journalctl -u chat-summary`.
The app logs one line per rejected request (status, path, group) to `docker compose logs app`, never message text.

## Tasker

Import `ChatSum.prj.xml` (long-press the Projects tab → Import Project), grant Tasker notification access, then set
these globals:

| Variable | Value |
|---|---|
| `%CHATSUM_URL` | `https://chats.gregolsky.pl/api/v1/ingest` |
| `%CHATSUM_TOKEN` | `INGEST_TOKEN` from `.env` |
| `%CHATSUM_KEY` | the secret from the WAF rule |
| `%CHATSUM_GROUPS` | `Exact group title=label;…`, labels as in `CHAT_GROUPS` |

The XML was written by hand. After import, open the HTTP Request action and check that the URL, the four headers and
the body are filled in, and turn **Follow Redirects off** so an unexpected redirect can't look like success.
A group matches when the notification title **is** the configured title, or is that title followed by `:` or ` (`
(WhatsApp's `Group: Sender` and `Group (3 messages): …`). A group merely named `Klasa 2B fake` does not match.
The task reads the notification from `%evtprm1` (app package), `%evtprm2` (title) and `%evtprm3` (text): with
the Notification event, `%an`, `%ntitle` and `%ntext` stay empty. To check what your phone sends, add
`setGlobal('CHATSUM_DEBUG', local('evtprm2'));` at the end of the JavaScriptlet and look at the Vars tab.

## Limits

- Muted chats, the open chat, and messages already read on another device produce no notification and are not logged.
  Set the groups to silent instead of muting them.
- The notification text (`%evtprm3`) can be truncated for long messages.
- No retry queue on the phone: a notification that arrives while the phone has no connection is lost.
- The same sender sending the exact same text twice within 14 days is stored once (this also absorbs re-posted
  notifications, so the phone doesn't dedupe).
- At most 1000 messages per group per 24 h are accepted (`429` beyond that), which caps what a leaked token can write.
- Other people's messages are stored for 14 days and sent to Anthropic (summary) and Telegram (summary only).
