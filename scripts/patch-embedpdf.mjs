// TRIAL (branch embedpdf-trial): Lampnote's change to EmbedPDF 3.5.0's engine (Apache-2.0, see
// node_modules/@embedpdf/viewer/LICENSE). Run before every build; it changes the copy in
// node_modules and does nothing the second time.
//
// What it changes: EmbedPDF's browser engine can only open a PDF from bytes it holds whole; its
// native Node build can also open one "from a file", reading only the parts PDFium asks for. In
// the browser build those three file calls only throw. Here they read byte ranges from Lampnote's
// own address (app://bundle/__pdfrange/<token>, served by the shell from the file on disk) with
// synchronous requests, which a worker may make; 256 KB pieces, the last 96 kept (24 MB). And the
// check that refused "open from a file" on the browser build goes.
//
// Result: a PDF opens without being read whole, and is not held whole in memory.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The engine's worker as the viewer starts it (from @embedpdf/engine), and the viewer's own copy.
const targets = [path.join(root, 'node_modules', '@embedpdf', 'engine', 'workers', 'embedpdf-worker.js'), path.join(root, 'node_modules', '@embedpdf', 'viewer', 'dist', 'embedpdf-worker.js')];
const version = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', '@embedpdf', 'viewer', 'package.json'), 'utf8')).version;
const MARK = '/*lampnote-range*/';
if (version !== '3.5.0') throw new Error(`patch-embedpdf: written for EmbedPDF 3.5.0, found ${version}. Check the change still fits before building.`);

const stubs = 'fromNodeFile(){throw Error("fromNodeFile() is only available on the native Node runtime")},readRange(){throw Error("readRange() is only available on the native Node runtime")},sizeOf(){throw Error("sizeOf() is only available on the native Node runtime")}';
const files =
  MARK +
  'fromNodeFile(p){const S=this.sizeOf(p),C=262144,M=96,K=new Map,rd=this.readRange.bind(this),chunk=i=>{let c=K.get(i);if(c){K.delete(i);K.set(i,c);return c}c=rd(p,i*C,Math.min(C,S-i*C));K.set(i,c);if(K.size>M)K.delete(K.keys().next().value);return c};' +
  'let n=a.alloc(12),r=null,o=!1;try{r=s.register("iiiii",(e,t,i,l)=>{let u=Number(t),d=Number(l);if(!Number.isSafeInteger(u)||!Number.isSafeInteger(d)||u<0||d<0||u+d>S)return 0;let w=0;' +
  'while(w<d){let at=u+w,ci=Math.floor(at/C),c=chunk(ci),off=at-ci*C,take=Math.min(c.length-off,d-w);if(take<=0)return 0;a.writeBytes(Number(i)+w,c.subarray(off,off+take));w+=take}return 1});' +
  'a.poke(n,"i32",S,0);a.poke(n,"i32",Number(r),4);a.poke(n,"i32",0,8);return{ptr:n,close(){if(o)return;o=!0;s.dispose(r);a.free(n);K.clear()}}}catch(e){r&&s.dispose(r);a.free(n);throw e}},' +
  'readRange(p,f,l){const x=new XMLHttpRequest;x.open("GET",p,!1);x.responseType="arraybuffer";x.setRequestHeader("Range","bytes="+f+"-"+(f+l-1));x.send();if(x.status!==206&&x.status!==200)throw Error("reading part of the PDF failed ("+x.status+")");return new Uint8Array(x.response)},' +
  'sizeOf(p){const x=new XMLHttpRequest;x.open("HEAD",p,!1);x.send();const n=Number(x.getResponseHeader("Content-Length"));if(!(n>=0))throw Error("the size of the PDF is not known");return n}';
const guard = 'if("native"!==this.runtime.kind)throw new N(G.NotImplemented,"\'layerFile\' needs the native Node runtime; open the file\'s bytes instead");';

for (const file of targets) {
  let text = fs.readFileSync(file, 'utf8');
  if (text.includes(MARK)) {
    console.log('Already changed: ' + path.relative(root, file));
    continue;
  }
  for (const [what, from] of [
    ['the file calls', stubs],
    ['the native-only check', guard],
  ]) {
    const n = text.split(from).length - 1;
    if (n !== 1) throw new Error(`patch-embedpdf: expected ${what} once in ${path.relative(root, file)}, found ${n}. EmbedPDF changed; the change must be redone.`);
  }
  text = text.replace(stubs, files).replace(guard, MARK);
  fs.writeFileSync(file, text);
  console.log('Changed for Lampnote (PDFs read a piece at a time): ' + path.relative(root, file));
}

// ---- Second change: a cap on the pages whose text layout is kept ----
// EmbedPDF's "page mirror" (packages/core, src/page-mirror.ts) loads a page's data when the page
// comes into view and then keeps it for as long as the document is open. The selection plugin's
// mirror holds each page's text layout (every glyph's box, twice: as read and as laid out): about
// 1 MB of script memory per page on a text-heavy book, 319 MB after visiting 315 pages, measured
// with Chrome's sampling heap profiler. Here the mirror keeps the 48 pages loaded last; an older
// page is read again when it is next needed (Lampnote's view asks for the pages on screen after
// every move, `warmVisible` in src/kinds/views/pdfViewEmbed.ts).
{
  const dir = path.join(root, 'node_modules', '@embedpdf', 'core', 'dist');
  const name = fs.readdirSync(dir).find((n) => n.endsWith('.js') && fs.readFileSync(path.join(dir, n), 'utf8').includes('function createPageMirror('));
  if (!name) throw new Error('patch-embedpdf: createPageMirror was not found in @embedpdf/core. EmbedPDF changed; the change must be redone.');
  const file = path.join(dir, name);
  let text = fs.readFileSync(file, 'utf8');
  const CAP = '/*lampnote-mirror-cap*/';
  if (text.includes(CAP)) console.log('Already changed: ' + path.relative(root, file));
  else {
    const a = '\tconst entryOf = (key) => entries.get(key);\n';
    const b = /(\t\t\tconst previous = entryOf\(key\)\?\.value;\n)(\t\t\tsetEntry\(key, \{\n\t\t\t\tpage,\n\t\t\t\tstatus: "ready",\n\t\t\t\tvalue\n\t\t\t\}\);\n)(\t\t\tannounce\(\{\n\t\t\t\tpage,\n\t\t\t\tcause: "load",)/;
    if (text.split(a).length !== 2 || !b.test(text)) throw new Error('patch-embedpdf: the page mirror in @embedpdf/core is not as expected. EmbedPDF changed; the change must be redone.');
    text = text.replace(
      a,
      a +
        `\t${CAP} const LAMPNOTE_MAX_PAGES = 48;\n` +
        '\tconst lampnoteTrim = (keep) => {\n' +
        '\t\tif (entries.size <= LAMPNOTE_MAX_PAGES) return;\n' +
        '\t\t// Pages being read (or holding a change) are not counted and not dropped.\n' +
        '\t\tlet n = 0;\n' +
        '\t\tfor (const k of entries.keys()) if (!inFlight.has(k) && !kept.has(k)) n += 1;\n' +
        '\t\tfor (const k of entries.keys()) {\n' +
        '\t\t\tif (n <= LAMPNOTE_MAX_PAGES) break;\n' +
        '\t\t\tif (k === keep || inFlight.has(k) || kept.has(k)) continue;\n' +
        '\t\t\tentries.delete(k);\n' +
        '\t\t\tviews.delete(k);\n' +
        '\t\t\tn -= 1;\n' +
        '\t\t}\n' +
        '\t};\n',
    );
    // A page loaded again moves to the newest end; then the oldest go.
    text = text.replace(b, '$1\t\t\tentries.delete(key);\n$2\t\t\tlampnoteTrim(key);\n$3');
    fs.writeFileSync(file, text);
    console.log('Changed for Lampnote (text layout kept for 48 pages): ' + path.relative(root, file));
  }
}
