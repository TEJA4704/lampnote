// What the person said about a table that the file itself cannot say: whether its first row
// holds the column names. Lampnote guesses (csv.ts); a guess can be wrong (a header made of
// years reads as data), so the choice made in the table is remembered per file, in the private
// store, never in the file.

import { backend } from '../backend/api';
import { debounce } from '../app/bus';
import { norm, rekeyPaths } from '../core/path';

let tables: Record<string, { header: boolean; t: number }> = {};

export async function loadTablePrefs() {
  // Read at every start: anything that is not a plain record of the right entries counts as empty.
  const v = await backend().storeGet<unknown>('tables').catch(() => null);
  tables = v && typeof v === 'object' && !Array.isArray(v) ? (Object.fromEntries(Object.entries(v as Record<string, any>).filter(([, x]) => x && typeof x === 'object' && typeof x.header === 'boolean')) as typeof tables) : {};
}

const persist = debounce(() => {
  const keys = Object.keys(tables);
  if (keys.length > 500) keys.sort((a, b) => (tables[a].t ?? 0) - (tables[b].t ?? 0)).slice(0, keys.length - 500).forEach((k) => delete tables[k]);
  backend().storeSet('tables', tables).catch(() => {});
}, 600);

/** true (the first row is names), false (it is data), or null when the person never said. */
export function tableHeaderChoice(path: string | null | undefined): boolean | null {
  return path ? (tables[norm(path)]?.header ?? null) : null;
}

export function setTableHeaderChoice(path: string | null | undefined, header: boolean) {
  if (!path) return;
  tables[norm(path)] = { header, t: Date.now() };
  persist();
}

export function retargetTablePrefs(from: string, to: string) {
  if (rekeyPaths(tables, from, to)) persist();
}
