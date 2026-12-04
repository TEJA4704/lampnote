// Icon packs in use: the one chosen in Settings → Look → Icons is read from the data folder's
// icon-packs folder, checked (path data only) and handed to ./icons.ts. Adding a pack from a file
// or an https address, and taking one away. A pack that cannot be used is said, and Lucide stays.
import { backend } from '../backend/api';
import { on } from '../app/bus';
import { setSetting, settings } from '../app/settings';
import { LUCIDE_PACK, checkPack, setIconPack, type IconPack } from './icons';
import { toast } from './overlays';

export interface PackInfo {
  id: string;
  name: string;
  author?: string;
  license?: string;
  licenseUrl?: string;
  count: number;
  /** Why it cannot be used, when it cannot. */
  problem?: string;
}

/** Lucide (built in) and every pack in the folder, usable or not. */
export async function listPacks(): Promise<PackInfo[]> {
  const out: PackInfo[] = [{ ...LUCIDE_PACK, count: 0 }];
  for (const f of await backend().listIconPacks().catch(() => [])) {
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
  if (id === 'lucide') return;
  await backend().removeIconPack(id);
  if (settings.iconPack === id) setSetting('iconPack', 'lucide');
}

export function initIconPacks() {
  on('settings', (key: string) => key === 'iconPack' && void loadIconPack());
  return loadIconPack();
}
