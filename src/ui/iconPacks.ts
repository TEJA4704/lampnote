// Icon packs in use: the one chosen in Settings → Look → Icons is built in (Lucide, Fluent,
// Phosphor) or read from the data folder's icon-packs folder, checked (path data only) and handed
// to ./icons.ts. Adding a pack from a file or an https address, and taking one away. A pack that
// cannot be used is said, and Lucide stays.
import { backend } from '../backend/api';
import { on } from '../app/bus';
import { setSetting, settings } from '../app/settings';
import { ICON_NAMES, LUCIDE_PACK, checkPack, setIconPack, type IconPack } from './icons';
import { toast } from './overlays';

export interface PackInfo {
  id: string;
  name: string;
  author?: string;
  license?: string;
  licenseUrl?: string;
  count: number;
  /** Ships with Lampnote (cannot be removed). */
  builtIn?: boolean;
  /** Why it cannot be used, when it cannot. */
  problem?: string;
}

/**
 * Packs that ship with Lampnote, beside Lucide: made with scripts/make-icon-pack.mjs from Fluent
 * (Microsoft's Windows icons, 24 px regular) and Phosphor (regular), both MIT; their licences are
 * in ./packs and in the app's licenses folder, the name maps in scripts/icon-maps. Each is read
 * only when chosen (a file of its own in the built app).
 */
const BUILT_IN: Record<string, () => Promise<unknown>> = {
  fluent: () => import('./packs/fluent.json').then((m) => m.default),
  phosphor: () => import('./packs/phosphor.json').then((m) => m.default),
};
export const isBuiltInPack = (id: string) => id === 'lucide' || id in BUILT_IN;
async function builtIn(id: string): Promise<{ pack: IconPack | null; why: string }> {
  try {
    return checkPack(await BUILT_IN[id](), id);
  } catch {
    return { pack: null, why: 'It could not be read.' };
  }
}

/** The built-in packs (Lucide first) and every pack in the folder, usable or not. */
export async function listPacks(): Promise<PackInfo[]> {
  const out: PackInfo[] = [{ ...LUCIDE_PACK, count: ICON_NAMES.length, builtIn: true }];
  for (const id of Object.keys(BUILT_IN)) {
    const { pack, why } = await builtIn(id);
    out.push(pack ? { id, name: pack.name, author: pack.author, license: pack.license, licenseUrl: pack.licenseUrl, count: Object.keys(pack.icons).length, builtIn: true } : { id, name: id, count: 0, builtIn: true, problem: why });
  }
  for (const f of await backend().listIconPacks().catch(() => [])) {
    if (isBuiltInPack(f.id)) continue; // (a file with a built-in pack's name, from before: the built-in one is used)
    let raw: unknown = null;
    try {
      raw = JSON.parse(f.json);
    } catch {
      out.push({ id: f.id, name: f.id, count: 0, problem: 'It is not JSON.' });
      continue;
    }
    const { pack, why } = checkPack(raw, f.id);
    out.push(pack ? { id: pack.id, name: pack.name, author: pack.author, license: pack.license, licenseUrl: pack.licenseUrl, count: Object.keys(pack.icons).length } : { id: f.id, name: f.id, count: 0, problem: why });
  }
  return out;
}

/** The pack chosen in Settings, in use (Lucide when it is built in, missing or not usable). */
export async function loadIconPack(): Promise<void> {
  const id = settings.iconPack;
  if (!id || id === 'lucide') return setIconPack(null);
  if (id in BUILT_IN) {
    const { pack, why } = await builtIn(id);
    if (!pack) toast(`The icon pack "${id}" is not used: ${why} Lucide is used instead.`, undefined, 9000);
    // (Chosen again while it was being read: the newer choice wins.)
    if (settings.iconPack === id) setIconPack(pack);
    return;
  }
  const found = (await backend().listIconPacks().catch(() => [])).find((p) => p.id === id);
  if (!found) {
    toast(`The icon pack "${id}" is no longer in the icon-packs folder, so Lucide is used.`);
    return setIconPack(null);
  }
  let pack: IconPack | null = null;
  let why = '';
  try {
    ({ pack, why } = checkPack(JSON.parse(found.json), id));
  } catch {
    why = 'It is not JSON.';
  }
  if (!pack) toast(`The icon pack "${id}" is not used: ${why} Lucide is used instead.`, undefined, 9000);
  setIconPack(pack);
}

/** Add a pack (from Windows' Open box, or an address); it is chosen at once if it can be used. */
export async function addPack(from: { url: string } | 'file'): Promise<string | null> {
  const r = from === 'file' ? await backend().installIconPackFile() : await backend().installIconPackUrl(from.url);
  if ('canceled' in r && r.canceled) return null;
  if (r.error || !r.id || !r.json) {
    toast(r.error ?? 'The icon pack could not be added.', undefined, 9000);
    return null;
  }
  const { pack, why } = checkPack(JSON.parse(r.json), r.id);
  if (!pack) {
    await backend().removeIconPack(r.id);
    toast(`The icon pack was not added: ${why}`, undefined, 9000);
    return null;
  }
  setSetting('iconPack', pack.id);
  toast(`${pack.name}: ${Object.keys(pack.icons).length} icons. Any icon it does not draw is drawn by Lucide.`);
  return pack.id;
}

export async function removePack(id: string) {
  if (isBuiltInPack(id)) return;
  await backend().removeIconPack(id);
  if (settings.iconPack === id) setSetting('iconPack', 'lucide');
}

export function initIconPacks() {
  on('settings', (key: string) => key === 'iconPack' && void loadIconPack());
  return loadIconPack();
}
