// Comic archives other than zip, read in the page: tar (.cbt). Gives Foliate.js's comic-book.js
// the same "loader" a zip gives it: the list of files and a way to read each one.
// (.cbz is a zip and goes through Foliate.js itself; .cb7 goes through archives7z.ts.)

export interface ArchiveLoader {
  entries: { filename: string }[];
  loadBlob: (name: string, type?: string) => Blob | null;
  getSize: (name: string) => number;
}

const text = (b: Uint8Array) => {
  const end = b.indexOf(0);
  return new TextDecoder().decode(end >= 0 ? b.subarray(0, end) : b);
};
const octal = (b: Uint8Array) => parseInt(text(b).trim() || '0', 8) || 0;

/** The files in a tar archive (ustar, GNU long names and pax names included). Nothing is unpacked until asked for. */
export function tarLoader(bytes: Uint8Array): ArchiveLoader {
  const files = new Map<string, Uint8Array>();
  let off = 0;
  let longName: string | null = null;
  let paxName: string | null = null;
  while (off + 512 <= bytes.length) {
    const head = bytes.subarray(off, off + 512);
    if (head.every((x) => x === 0)) break;
    const size = octal(head.subarray(124, 136));
    const type = String.fromCharCode(head[156] || 48);
    const prefix = text(head.subarray(345, 500));
    let name = text(head.subarray(0, 100));
    if (prefix) name = prefix + '/' + name;
    const start = off + 512;
    const data = bytes.subarray(start, Math.min(bytes.length, start + size));
    off = start + Math.ceil(size / 512) * 512;
    if (type === 'L') {
      longName = text(data);
      continue;
    }
    if (type === 'x') {
      const m = /\d+ path=([^\n]*)\n/.exec(new TextDecoder().decode(data));
      paxName = m ? m[1] : null;
      continue;
    }
    if (type === '0' || type === '\0' || type === '7') {
      const full = (paxName ?? longName ?? name).replace(/\\/g, '/');
      // A name that climbs out of the archive is only a name here (nothing is written to disk), but it is kept tidy.
      files.set(full.replace(/^(\.\.\/|\/)+/, ''), data);
    }
    longName = null;
    paxName = null;
  }
  return {
    entries: [...files.keys()].map((filename) => ({ filename })),
    loadBlob: (name, type) => {
      const d = files.get(name);
      return d ? new Blob([d as BlobPart], type ? { type } : undefined) : null;
    },
    getSize: (name) => files.get(name)?.length ?? 0,
  };
}
