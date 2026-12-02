// Comics packed with 7-Zip (.cb7): the native core decodes the pictures (pure Rust, see
// native/src/seven.rs) and the comic view asks for one at a time.

import { backend } from '../backend/api';

const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif', jxl: 'image/jxl' };

export async function sevenZipLoader(path: string) {
  const { id, entries } = await backend().sevenOpen(path);
  const sizes = new Map(entries.map((e) => [e.name, e.size]));
  return {
    id,
    entries: entries.map((e) => ({ filename: e.name })),
    loadBlob: async (name: string, type?: string) => {
      if (!sizes.has(name)) return null;
      const bytes = await backend().sevenRead(id, name);
      return new Blob([bytes as BlobPart], { type: type ?? MIME[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? '' });
    },
    getSize: (name: string) => sizes.get(name) ?? 0,
    close: () => backend().sevenClose(id),
  };
}
