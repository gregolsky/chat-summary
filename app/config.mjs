// CHAT_GROUPS is parsed here only; summarize.sh asks the CLI for the list instead of splitting it itself.
const LABEL = /^[a-z0-9-]{1,32}$/;

export function parseGroups(raw = process.env.CHAT_GROUPS || '') {
  const groups = raw.split(',').map((g) => g.trim()).filter(Boolean);
  const bad = groups.filter((g) => !LABEL.test(g));
  if (bad.length) throw new Error(`CHAT_GROUPS: invalid label(s) ${bad.join(', ')}, use a-z 0-9 -`);
  if (!groups.length) throw new Error('CHAT_GROUPS is empty');
  return new Set(groups);
}
