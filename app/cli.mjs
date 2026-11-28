// Used by summarize.sh through `docker compose exec`:
//   groups               -> configured labels, one per line
//   prompt               -> the system prompt
//   pending <grp>        -> id of the newest unsummarised message, or 0
//   dump <grp> <maxId>   -> prompt input: <kontekst> (up to the cursor) + <nowe> (after it, up to maxId)
//   ack <grp> <maxId>    -> move the cursor forward once the summary was delivered
import { openStore } from './store.mjs';
import { parseGroups } from './config.mjs';
import { SYSTEM_PROMPT, renderInput } from './prompt.mjs';

const USAGE = 'usage: groups | prompt | pending <grp> | dump <grp> <maxId> | ack <grp> <maxId>';

export function run(store, groups, [cmd, grp, maxArg]) {
  if (!['groups', 'prompt', 'pending', 'dump', 'ack'].includes(cmd)) throw new Error(USAGE);
  if (cmd === 'groups') return [...groups].join('\n');
  if (cmd === 'prompt') return SYSTEM_PROMPT;
  if (!groups.has(grp)) throw new Error(`unknown group: ${grp}`);
  if (cmd === 'pending') return String(store.newest(grp));

  const max = Number(maxArg);
  if (!Number.isSafeInteger(max) || max < 1) throw new Error(`bad maxId: ${maxArg}`);
  const cursor = store.cursor(grp);
  if (cmd === 'dump') {
    if (max <= cursor) throw new Error(`nothing new in ${grp} up to ${max} (cursor ${cursor})`);
    return renderInput(store.between(grp, 0, cursor), store.between(grp, cursor, max));
  }
  return store.ack(grp, max) ? 'ok' : `unchanged (cursor ${cursor})`;
}

if (import.meta.main) {
  try { process.stdout.write(run(openStore(), parseGroups(), process.argv.slice(2)) + '\n'); }
  catch (e) { console.error(e.message); process.exit(1); }
}
