# chat-summary

WhatsApp/Messenger notifications from chosen parents' groups → Tasker → Cloudflare Tunnel (behind Access) →
a small Node app on the Pi → SQLite (14 days). At 18:00 and 20:00 the Pi summarises each group's new messages
with `claude -p`, reading the earlier 14 days as context, and sends one Telegram message per group.

```
Tasker ──HTTPS + CF Access service token + bearer──► Cloudflare ──tunnel──► cloudflared ─► app (no ports, no internet)
                                                                                            │ SQLite in a Docker volume
summarize.sh (systemd timer) ── docker compose exec app node cli.mjs … ── claude -p (no tools) ── Telegram
```

No npm dependencies: `node:http`, `node:sqlite`, `node:crypto`. Images and actions are pinned by digest/SHA and
kept current by Dependabot.

Layout: `store.mjs` (the only module with SQL) · `config.mjs` (group labels) · `prompt.mjs` (system prompt +
formatting of untrusted text) · `server.mjs` (HTTP boundary) · `cli.mjs` (commands for `summarize.sh`).
Tests: `node --test app/test.mjs` (Node ≥ 24.2, for `import.meta.main`).

## Cloudflare (once)

1. Zero Trust → Networks → Tunnels → Create tunnel (cloudflared). Copy the token into `.env` as `TUNNEL_TOKEN`.
   Public hostname: `chats.gregolsky.pl` → `http://app:8080`.
2. Zero Trust → Access → Service credentials → create a service token (keep the Client ID and Secret for Tasker).
3. Access → Applications → Self-hosted, domain `chats.gregolsky.pl`, one policy: action **Service Auth**, include
   that service token. Nothing else may pass.

## Pi (once)

```sh
git clone https://github.com/<you>/chat-summary.git ~/chat-summary && cd ~/chat-summary
cp .env.example .env && chmod 600 .env && $EDITOR .env
docker compose up -d --build
curl -fsSL https://claude.ai/install.sh | bash   # then: claude setup-token → CLAUDE_CODE_OAUTH_TOKEN in .env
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
| `%CHATSUM_URL` | `https://chats.gregolsky.pl/ingest` |
| `%CHATSUM_TOKEN` | `INGEST_TOKEN` from `.env` |
| `%CHATSUM_CF_ID`, `%CHATSUM_CF_SECRET` | Access service token |
| `%CHATSUM_GROUPS` | `Exact group title=label;…`, labels as in `CHAT_GROUPS` |

The XML was written by hand. After import, open the HTTP Request action and check that the URL, the four headers and
the body are filled in, and turn **Follow Redirects off**: Access redirects to a login page when the token is wrong,
and following that would look like success.
A group matches when the notification title **is** the configured title, or is that title followed by `:` or ` (`
(WhatsApp's `Group: Sender` and `Group (3 messages): …`). A group merely named `Klasa 2B fake` does not match.
To check what your phone sends, add a temporary Flash `%an | %ntitle` action and post in each group.

## Limits

- Muted chats, the open chat, and messages already read on another device produce no notification and are not logged.
  Set the groups to silent instead of muting them.
- `%ntext` can be truncated for long messages.
- No retry queue on the phone: a notification that arrives while the phone has no connection is lost.
- The same sender sending the exact same text twice within 14 days is stored once (this also absorbs re-posted
  notifications, so the phone doesn't dedupe).
- At most 1000 messages per group per 24 h are accepted (`429` beyond that), which caps what a leaked token can write.
- Other people's messages are stored for 14 days and sent to Anthropic (summary) and Telegram (summary only).
