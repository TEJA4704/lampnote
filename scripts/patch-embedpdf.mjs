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
