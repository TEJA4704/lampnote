// Make a Lampnote icon pack from a folder of SVG icons (Fluent, Phosphor, Material Symbols, your
// own…): node scripts/make-icon-pack.mjs <map.json> <out.json>
//
// map.json:
//   {
//     "name": "Fluent", "author": "Microsoft", "license": "MIT",
//     "licenseUrl": "https://github.com/microsoft/fluentui-system-icons/blob/main/LICENSE",
//     "style": "fill",                      // "line" (drawn as lines, like Lucide) or "fill"
//     "strokeWidth": 1.75,                  // line packs only, on the 24 grid
//     "folder": "path/to/svg/folder",
//     "icons": { "folder": "folder_24_regular.svg", "search": "search_24_regular.svg", … }
//   }
//
// Each SVG's shapes (path, circle, ellipse, rect, line, polyline, polygon) become path data on a
// 24 × 24 grid (its viewBox scaled, whatever its size). A transform attribute is not followed:
// such an icon is reported and left out (Lucide draws it). The names are Lampnote's (see
// docs/ICON_PACKS.md); a name left out is drawn by Lucide.
import fs from 'node:fs';
import path from 'node:path';

const [mapFile, outFile] = process.argv.slice(2);
if (!mapFile || !outFile) {
  console.error('usage: node scripts/make-icon-pack.mjs <map.json> <out.json>');
  process.exit(2);
}
const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
const folder = path.resolve(path.dirname(mapFile), map.folder ?? '.');

const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`).exec(tag) ?? new RegExp(`\\s${name}\\s*=\\s*'([^']*)'`).exec(tag);
  return m ? m[1] : null;
};
const num = (v) => Number(v ?? 0);

/** Path data moved and scaled onto the 24 grid: x' = (x - minX) * s, y' = (y - minY) * s. */
function transformPath(d, minX, minY, s) {
  const tokens = d.match(/[MmZzLlHhVvCcSsQqTtAa]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  const out = [];
  let cmd = '';
  let i = 0;
  const f = (v) => String(Math.round(v * 1000) / 1000);
  const take = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) cmd = tokens[i++];
    const abs = cmd === cmd.toUpperCase();
    const X = (v) => (abs ? (v - minX) * s : v * s);
    const Y = (v) => (abs ? (v - minY) * s : v * s);
    const lower = cmd.toLowerCase();
    if (lower === 'z') {
      out.push(cmd);
      continue;
    }
    const pairs = { m: 1, l: 1, t: 1, c: 3, s: 2, q: 2 }[lower];
    if (pairs) {
      const nums = [];
      for (let k = 0; k < pairs; k++) nums.push(f(X(take())), f(Y(take())));
      out.push(cmd + nums.join(' '));
      if (lower === 'm') cmd = abs ? 'L' : 'l'; // more pairs after a move are lines
    } else if (lower === 'h') out.push(cmd + f(X(take())));
    else if (lower === 'v') out.push(cmd + f(Y(take())));
    else if (lower === 'a') {
      const rx = take() * s, ry = take() * s, rot = take(), large = take(), sweep = take(), x = X(take()), y = Y(take());
      out.push(`${cmd}${f(rx)} ${f(ry)} ${rot} ${large} ${sweep} ${f(x)} ${f(y)}`);
    } else throw new Error(`unknown path command "${cmd}"`);
  }
  return out.join('');
}

function svgToPaths(svg) {
  if (/\stransform\s*=/.test(svg)) throw new Error('it uses transform');
  const vb = (attr(svg.match(/<svg[^>]*>/)?.[0] ?? '', 'viewBox') ?? '0 0 24 24').trim().split(/[\s,]+/).map(Number);
  const [minX, minY, w] = vb;
  const s = 24 / w;
  const paths = [];
  for (const tag of svg.match(/<(path|circle|ellipse|rect|line|polyline|polygon)\b[^>]*>/g) ?? []) {
    const kind = tag.match(/^<(\w+)/)[1];
    if (attr(tag, 'fill') === 'none' && attr(tag, 'stroke') === null && kind !== 'path') continue;
    let d = '';
    if (kind === 'path') d = attr(tag, 'd') ?? '';
    else if (kind === 'circle' || kind === 'ellipse') {
      const rx = num(attr(tag, 'r') ?? attr(tag, 'rx')), ry = num(attr(tag, 'r') ?? attr(tag, 'ry')), cx = num(attr(tag, 'cx')), cy = num(attr(tag, 'cy'));
      d = `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
    } else if (kind === 'rect') {
      const x = num(attr(tag, 'x')), y = num(attr(tag, 'y')), wd = num(attr(tag, 'width')), ht = num(attr(tag, 'height'));
      const rx = Math.min(num(attr(tag, 'rx') ?? attr(tag, 'ry')), wd / 2), ry = Math.min(num(attr(tag, 'ry') ?? attr(tag, 'rx')), ht / 2);
      d = rx || ry
        ? `M${x + rx} ${y}H${x + wd - rx}A${rx} ${ry} 0 0 1 ${x + wd} ${y + ry}V${y + ht - ry}A${rx} ${ry} 0 0 1 ${x + wd - rx} ${y + ht}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + ht - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`
        : `M${x} ${y}H${x + wd}V${y + ht}H${x}Z`;
    } else if (kind === 'line') d = `M${attr(tag, 'x1')} ${attr(tag, 'y1')}L${attr(tag, 'x2')} ${attr(tag, 'y2')}`;
    else {
      const nums = (attr(tag, 'points') ?? '').trim().split(/[\s,]+/).map(Number);
      for (let k = 0; k + 1 < nums.length; k += 2) d += `${k ? 'L' : 'M'}${nums[k]} ${nums[k + 1]}`;
      if (kind === 'polygon') d += 'Z';
    }
    if (d) paths.push(transformPath(d, minX, minY, s));
  }
  return paths;
}

const icons = {};
const skipped = [];
for (const [name, file] of Object.entries(map.icons ?? {})) {
  try {
    const paths = svgToPaths(fs.readFileSync(path.join(folder, file), 'utf8'));
    if (!paths.length) throw new Error('no shapes');
    icons[name] = paths;
  } catch (err) {
    skipped.push(`${name} (${file}): ${err.message}`);
  }
}
const pack = {
  'lampnote-icon-pack': 1,
  name: map.name,
  author: map.author,
  license: map.license,
  licenseUrl: map.licenseUrl,
  style: map.style === 'fill' ? 'fill' : 'line',
  ...(map.strokeWidth ? { strokeWidth: map.strokeWidth } : {}),
  icons,
};
fs.writeFileSync(outFile, JSON.stringify(pack, null, 1));
console.log(`${map.name}: ${Object.keys(icons).length} icons written to ${outFile}`);
for (const s of skipped) console.log('  left out: ' + s);
