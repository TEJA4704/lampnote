// Small files to read, made from nothing, for the probes of the reader views: PNG pictures,
// EPUB and FB2 books, CBZ, CBT and CB7 comics, and PDFs (with contents, links, a script and a
// "launch" action). Nothing here comes from the internet or from the person's own files.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { zipSync, strToU8 } from 'fflate';
import { root } from './launch.mjs';

// ---------------------------------------------------------------- PNG
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** A PNG of w × h: two colour bands and a darker square, so a picture of it is easy to recognise. */
export function png(w, h, [r, g, b] = [72, 136, 200], label = 0) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      const inSquare = x > w * 0.3 && x < w * 0.7 && y > h * 0.3 && y < h * 0.7;
      const band = y < h / 2 ? 1 : 0.8;
      raw[o] = inSquare ? (label * 37) % 255 : Math.round(r * band);
      raw[o + 1] = inSquare ? 40 : Math.round(g * band);
      raw[o + 2] = inSquare ? 60 : Math.round(b * band);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// ---------------------------------------------------------------- EPUB
/**
 * An EPUB 3 book. `chapters`: [{ title, body (XHTML inside <body>) }]. `extra`: more files
 * ({ 'OEBPS/x': string | Buffer }) and `manifestExtra` lines, for hostile books.
 */
export function epub({ title = 'A Test Book', chapters, extra = {}, manifestExtra = '', headExtra = '' }) {
  const files = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
  };
  const items = chapters.map((c, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('');
  const spine = chapters.map((_, i) => `<itemref idref="c${i}"/>`).join('');
  files['OEBPS/content.opf'] = strToU8(`<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">lampnote-test-${title.replace(/\W/g, '')}</dc:identifier><dc:title>${title}</dc:title><dc:language>en</dc:language><meta property="dcterms:modified">2026-12-02T00:00:00Z</meta></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${items}${manifestExtra}</manifest><spine>${spine}</spine></package>`);
  files['OEBPS/nav.xhtml'] = strToU8(`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>${chapters.map((c, i) => `<li><a href="c${i}.xhtml">${c.title}</a></li>`).join('')}</ol></nav></body></html>`);
  chapters.forEach((c, i) => {
    files[`OEBPS/c${i}.xhtml`] = strToU8(`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${c.title}</title>${headExtra}</head><body><h1>${c.title}</h1>${c.body}</body></html>`);
  });
  for (const [k, v] of Object.entries(extra)) files[k] = typeof v === 'string' ? strToU8(v) : new Uint8Array(v);
  return Buffer.from(zipSync(files));
}

/** Paragraphs of plain words, numbered, so a place in a book can be recognised. */
export function prose(chapter, paragraphs = 30) {
  return Array.from({ length: paragraphs }, (_, p) => `<p>Chapter ${chapter}, paragraph ${p + 1}. The quick brown fox jumps over the lazy dog while the lamp burns low and the reader turns the page, one more line to read.</p>`).join('');
}

// ---------------------------------------------------------------- FB2
export function fb2({ title = 'An FB2 Book', sections }) {
  return `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><genre>prose</genre><author><first-name>Test</first-name><last-name>Writer</last-name></author><book-title>${title}</book-title><lang>en</lang></title-info></description>
<body>${sections.map((s) => `<section><title><p>${s.title}</p></title>${s.paragraphs.map((p) => `<p>${p}</p>`).join('')}</section>`).join('')}</body></FictionBook>`;
}

// ---------------------------------------------------------------- comics
export function cbz(pages) {
  const files = {};
  pages.forEach((buf, i) => (files[`page-${String(i + 1).padStart(3, '0')}.png`] = new Uint8Array(buf)));
  return Buffer.from(zipSync(files, { level: 0 }));
}
export function cbt(pages) {
  const blocks = [];
  pages.forEach((buf, i) => {
    const name = `page-${String(i + 1).padStart(3, '0')}.png`;
    const head = Buffer.alloc(512);
    head.write(name, 0, 'utf8');
    head.write('0000644\0', 100);
    head.write('0000000\0', 108);
    head.write('0000000\0', 116);
    head.write(buf.length.toString(8).padStart(11, '0') + '\0', 124);
    head.write('00000000000\0', 136);
    head.write('        ', 148);
    head[156] = 48;
    head.write('ustar\0', 257);
    head.write('00', 263);
    let sum = 0;
    for (const b of head) sum += b;
    head.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(head, buf, Buffer.alloc((512 - (buf.length % 512)) % 512));
  });
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}
/** A .cb7, made with the 7-Zip that electron-winstaller carries. Null when it is not there. */
export function cb7(pages, dir) {
  // The copy kept for electron-winstaller wants its library beside it under the plain name.
  const vendor = path.join(root, 'node_modules', 'electron-winstaller', 'vendor');
  if (!fs.existsSync(path.join(vendor, '7z-x64.exe')) || !fs.existsSync(path.join(vendor, '7z-x64.dll'))) return null;
  const tool = fs.mkdtempSync(path.join(dir, '7z-'));
  fs.copyFileSync(path.join(vendor, '7z-x64.exe'), path.join(tool, '7z.exe'));
  fs.copyFileSync(path.join(vendor, '7z-x64.dll'), path.join(tool, '7z.dll'));
  const exe = path.join(tool, '7z.exe');
  const tmp = fs.mkdtempSync(path.join(dir, 'cb7-'));
  pages.forEach((buf, i) => fs.writeFileSync(path.join(tmp, `page-${String(i + 1).padStart(3, '0')}.png`), buf));
  const out = path.join(dir, `made-${Date.now()}.7z`);
  execFileSync(exe, ['a', '-t7z', '-ms=on', out, path.join(tmp, '*.png')], { stdio: 'ignore' });
  const bytes = fs.readFileSync(out);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(tool, { recursive: true, force: true });
  fs.rmSync(out, { force: true });
  return bytes;
}

// ---------------------------------------------------------------- PDF
/**
 * A PDF written object by object. `pages`: arrays of text lines (Helvetica, a standard font the
 * file does not carry). `outline`: [{ title, page }]. `links`: [{ page, rect, uri | goto | launch | js }].
 * `openJs`: a script to run on opening (it must never run). `fields`: text fields to fill in,
 * [{ page, name, rect, value }], with a script on each that must never run either.
 */
// `pictures`: [{ page, rect: [x, y, width, height], rgb: [r, g, b] }], each a picture of one
// colour (an image of one pixel, stretched), in PDF units from the bottom-left corner.
// `sizes`: [[width, height], …] per page (612 × 792 when left out). `rotate`: a quarter turn per
// page (0, 90, 180, 270). `xrefStream`: the table of objects is written as a stream (PDF 1.5, as
// most programs write it today) instead of the old plain table. `junk`: that many bytes of
// something else before the PDF begins (a mail header, say), which readers put up with.
export function pdf({ pages, outline = [], links = [], openJs = null, fields = [], pictures = [], sizes = [], rotate = [], xrefStream = false, junk = 0 }) {
  const objs = [];
  const add = (s) => (objs.push(s), objs.length);
  const catalog = add('');
  const pagesObj = add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pageIds = [];
  const fieldIds = [];
  pages.forEach((lines, i) => {
    const text = lines.map((l, k) => `BT /F1 14 Tf 72 ${(sizes[i]?.[1] ?? 792) - 52 - k * 22} Td (${l.replace(/[()\\]/g, (m) => '\\' + m)}) Tj ET`).join('\n');
    const pics = pictures
      .filter((p) => p.page === i)
      .map((p) => ({ ...p, id: add(`<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length 7 >>\nstream\n${p.rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}>\nendstream`) }));
    const drawn = [text, ...pics.map((p, k) => `q ${p.rect[2]} 0 0 ${p.rect[3]} ${p.rect[0]} ${p.rect[1]} cm /Im${k} Do Q`)].join('\n');
    const content = add(`<< /Length ${Buffer.byteLength(drawn)} >>\nstream\n${drawn}\nendstream`);
    const annots = links
      .filter((l) => l.page === i)
      .map((l) => {
        const action = l.uri ? `<< /S /URI /URI (${l.uri}) >>` : l.launch ? `<< /S /Launch /F (${l.launch}) >>` : l.js ? `<< /S /JavaScript /JS (${l.js}) >>` : null;
        const dest = l.goto !== undefined ? ` /Dest [PAGE${l.goto} 0 R /XYZ 0 792 null]` : '';
        return add(`<< /Type /Annot /Subtype /Link /Rect [${l.rect.join(' ')}] /Border [0 0 0]${action ? ` /A ${action}` : ''}${dest} >>`);
      });
    for (const f of fields.filter((f) => f.page === i)) {
      const w = add(`<< /Type /Annot /Subtype /Widget /FT /Tx /T (${f.name}) /Rect [${f.rect.join(' ')}] /F 4 /DA (/Helv 12 Tf 0 g) /V (${f.value ?? ''}) /MK << /BC [0.5 0.5 0.5] >> /AA << /K << /S /JavaScript /JS (app.alert\\(1\\)) >> >> /P PAGEOBJ${i} >>`);
      annots.push(w);
      fieldIds.push(w);
    }
    const id = add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${sizes[i]?.[0] ?? 612} ${sizes[i]?.[1] ?? 792}]${rotate[i] ? ` /Rotate ${rotate[i]}` : ''} /Resources << /Font << /F1 ${font} 0 R >>${pics.length ? ` /XObject << ${pics.map((p, k) => `/Im${k} ${p.id} 0 R`).join(' ')} >>` : ''} >> /Contents ${content} 0 R${annots.length ? ` /Annots [${annots.map((a) => `${a} 0 R`).join(' ')}]` : ''} >>`);
    pageIds.push(id);
  });
  let outlinesRef = '';
  if (outline.length) {
    const first = objs.length + 2;
    const outlines = add(`<< /Type /Outlines /First ${first} 0 R /Last ${first + outline.length - 1} 0 R /Count ${outline.length} >>`);
    outline.forEach((o, k) => {
      add(`<< /Title (${o.title}) /Parent ${outlines} 0 R${k ? ` /Prev ${first + k - 1} 0 R` : ''}${k < outline.length - 1 ? ` /Next ${first + k + 1} 0 R` : ''} /Dest [${pageIds[o.page]} 0 R /XYZ 0 792 null] >>`);
    });
    outlinesRef = ` /Outlines ${outlines} 0 R /PageMode /UseOutlines`;
  }
  const js = openJs ? ` /OpenAction << /S /JavaScript /JS (${openJs}) >>` : '';
  const form = fieldIds.length ? ` /AcroForm << /Fields [${fieldIds.map((f) => `${f} 0 R`).join(' ')}] /NeedAppearances true /DA (/Helv 12 Tf 0 g) /DR << /Font << /Helv ${font} 0 R >> >> >>` : '';
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R${outlinesRef}${js}${form} >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${pageIds.map((p) => `${p} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  const fixed = objs.map((o) => o.replace(/PAGEOBJ(\d+)/g, (_, n) => `${pageIds[+n]} 0 R`).replace(/PAGE(\d+)/g, (_, n) => String(pageIds[+n])));
  let out = '%PDF-1.7\n%\xe2\xe3\xcf\xd3\n';
  // (written below)
  const offsets = [];
  fixed.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  const before = junk ? Buffer.from(Array.from({ length: junk }, (_, k) => 'Received: from somewhere by a mail program\n'.charCodeAt(k % 43))) : Buffer.alloc(0);
  if (xrefStream) {
    // One entry per object: its kind (1 = in the file), where it starts (4 bytes), its generation (2).
    const n = fixed.length + 2; // object 0, the objects, and this table itself
    const rows = Buffer.alloc(n * 7);
    rows[0] = 0;
    rows.writeUInt16BE(65535, 5);
    [...offsets, xref].forEach((o, k) => {
      rows[(k + 1) * 7] = 1;
      rows.writeUInt32BE(o, (k + 1) * 7 + 1);
    });
    const head = `${fixed.length + 1} 0 obj\n<< /Type /XRef /Size ${n} /W [1 4 2] /Root ${catalog} 0 R /Length ${rows.length} >>\nstream\n`;
    return Buffer.concat([before, Buffer.from(out.replace('%PDF-1.7', '%PDF-1.5') + head, 'latin1'), rows, Buffer.from(`\nendstream\nendobj\nstartxref\n${xref}\n%%EOF\n`, 'latin1')]);
  }
  if (junk) return Buffer.concat([before, Buffer.from(out + `xref\n0 ${fixed.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${fixed.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1')]);
  out += `xref\n0 ${fixed.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${fixed.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** The same PDF locked with a password (RC4, by pypdf when Python has it). Null when it cannot be made here. */
export function lockedPdf(bytes, password, dir) {
  const src = path.join(dir, `plain-${Date.now()}.pdf`);
  const dst = src.replace('plain-', 'locked-');
  fs.writeFileSync(src, bytes);
  try {
    execFileSync('python', ['-c', `import sys\nfrom pypdf import PdfReader, PdfWriter\nw = PdfWriter(clone_from=PdfReader(sys.argv[1]))\nw.encrypt(sys.argv[3], algorithm='RC4-128')\nw.write(sys.argv[2])`, src, dst, password], { stdio: 'ignore' });
    return fs.readFileSync(dst);
  } catch {
    return null;
  } finally {
    fs.rmSync(src, { force: true });
    fs.rmSync(dst, { force: true });
  }
}
