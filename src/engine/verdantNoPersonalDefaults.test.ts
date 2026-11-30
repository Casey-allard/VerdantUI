/** Shipped sources name no person or helper: no Prism ID, personal mailbox, group thread id or home path. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const ROOTS = ['src', 'scripts', 'public'];
const PERSONAL = [/prism:afflom-[0-9a-f]{8}/, /k51qzi5uqu5d[a-z0-9]{50}/, /thr-(ef2ca26ed759|ea625339b348|72ebd27b00db|b22e0dba1bf2)/, /'Alex( Browser)?'/, /prism:(claude|agent)-[0-9a-f]{8}/, /\/home\/(?!user\b)[a-z][a-z0-9_-]*\//];
// Studio-generated files are fixed by their generator's digest; a stray mention there is fixed in
// Studio and regenerated, so comments in them are reported separately, not edited by hand.
const shipped = (p: string) => !/\.test\.|[\\/]generated[\\/]studio[\\/]/.test(p);

function* files(dir: string): Generator<string> {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(ts|tsx|mjs|js|json)$/.test(p) && shipped(p)) yield p;
  }
}

describe('no personal defaults in shipped sources', () => {
  it('names no human Prism ID, personal mailbox, group thread id or person label', () => {
    const hits: string[] = [];
    for (const root of ROOTS) {
      for (const f of files(root)) {
        const text = readFileSync(f, 'utf8');
        for (const re of PERSONAL) {
          const m = re.exec(text);
          if (m) hits.push(`${f}: ${m[0]}`);
        }
      }
    }
    assert.deepEqual(hits, []);
  });
});
