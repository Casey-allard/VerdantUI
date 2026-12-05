import { realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * True when this module is the program being run. Compares both the resolved path and the
 * file's base name, so that in a single-file bundle (where every module shares one
 * import.meta.url) only the module whose name matches the running file acts as main.
 */
export function isEntryModule(importMetaUrl: string, ...names: readonly (string | RegExp)[]): boolean {
  const argv1 = process.argv[1];
  if (argv1 === undefined) return false;
  const entry = resolve(argv1);
  const modulePath = resolve(fileURLToPath(importMetaUrl));
  if (entry !== modulePath) {
    // macOS temp/cache roots and user launch directories may be symlink aliases.
    try { if (realpathSync(entry) !== realpathSync(modulePath)) return false; }
    catch { return false; }
  }
  const base = basename(argv1).replace(/\.(ts|mts|js|mjs)$/, '');
  return names.some((n) => (typeof n === 'string' ? n === base : n.test(base)));
}
