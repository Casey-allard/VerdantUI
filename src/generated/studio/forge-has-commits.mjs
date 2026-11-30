// verdant_forge_has_commits (Studio.Agent.Mcp.Forge): whether every listed commit of an older capsule is inside a target
// capsule, the ancestry redundancy check an MCP-only node runs before counting an old capsule as migrated. Its input is
// capsuleKappa with either commits[] or the CID of a push-inbox block holding {commits: [...]}; its answer is
// {presentCount, absent[]}. A commit id is a Git object name: 40 hex digits under SHA-1 or 64 under SHA-256 (Git
// hash-function-transition). The node gives capsuleCommits(kappa), a Set of the capsule's commit ids or null, and
// inboxBlock(cid), the bytes of a verified push-inbox block or null; cidOf is the push engine's CIDv1 raw sha2-256.
export const tool = {
  name: 'verdant_forge_has_commits',
  description: 'Check whether every listed commit is inside a capsule. Give capsuleKappa and either commits or the CID of a push-inbox block that holds {commits}. Answers {presentCount, absent}; absent empty means the source is redundant.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['capsuleKappa'],
    properties: {
      capsuleKappa: { type: 'string', pattern: '^[0-9a-f]{64}$' },
      commits: { type: 'array', items: { type: 'string', pattern: '^([0-9a-f]{40}|[0-9a-f]{64})$' } },
      cid: { type: 'string' } } },
};
export class Refusal extends Error { constructor(code, why) { super('refused ' + code + ': ' + why); this.code = code; } }
const COMMIT = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
export async function hasCommits(node, { capsuleKappa, commits, cid }, cidOf) {
  if ((commits === undefined) === (cid === undefined)) throw new Refusal(commits === undefined ? 'ERR_NO_COMMITS' : 'ERR_AMBIGUOUS_INPUT', commits === undefined ? 'give commits or the CID of a push-inbox block that holds them' : 'give commits or a push-inbox CID, not both');
  const held = await node.capsuleCommits(capsuleKappa);
  if (!held) throw new Refusal('ERR_UNKNOWN_CAPSULE', capsuleKappa + ' is no capsule this node holds');
  let list = commits;
  if (cid !== undefined) {
    const bytes = await node.inboxBlock(cid);
    if (!bytes || (await cidOf(bytes)) !== cid) throw new Refusal('ERR_NOT_IN_INBOX', cid + ' names no verified block of the push inbox');
    try { list = JSON.parse(new TextDecoder().decode(bytes)).commits; } catch { list = undefined; }
    if (!Array.isArray(list)) throw new Refusal('ERR_BAD_BLOCK', 'the push-inbox block holds no commits array');
  }
  if (list.length === 0) throw new Refusal('ERR_NO_COMMITS', 'the commit list is empty, so it proves no ancestry');
  const bad = list.find((c) => typeof c !== 'string' || !COMMIT.test(c));
  if (bad !== undefined) throw new Refusal('ERR_BAD_COMMIT', String(bad).slice(0, 80) + ' is no Git object name of 40 or 64 lower case hex digits');
  const absent = [...new Set(list)].filter((c) => !held.has(c));
  return { presentCount: new Set(list).size - absent.length, absent };
}
