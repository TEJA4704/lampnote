// Renderers for the rich blocks: maths, Mermaid diagrams, Vega-Lite charts,
// Graphviz graphs, and sanitised HTML. Heavy libraries load only when a
// document first needs them. Colours come from the active theme.

import DOMPurify from 'dompurify';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { backend } from '../backend/api';
import { settings } from '../app/settings';
import { dirname, isAbsolute, isRemote, join, decodeTarget } from '../core/path';

// ---------- theme colours ----------

export interface ThemeColors {
  bg: string;
  surface: string;
  surface2: string;
  text: string;
  muted: string;
  faint: string;
  border: string;
  accent: string;
  accentSoft: string;
  fontBody: string;
  fontMono: string;
  key: string;
}

export function themeColors(): ThemeColors {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  return {
    bg: v('--bg'),
    surface: v('--surface'),
    surface2: v('--surface-2'),
    text: v('--text'),
    muted: v('--muted'),
    faint: v('--faint'),
    border: v('--border'),
    accent: v('--accent'),
    accentSoft: v('--accent-soft'),
    fontBody: v('--font-ui') || 'sans-serif',
    fontMono: v('--font-mono') || 'monospace',
    key: document.documentElement.dataset.theme ?? '',
  };
}

const PALETTE_LIGHT = ['#b4532a', '#2f6f8f', '#6b7d2a', '#8a4f9e', '#c08a1e', '#3d8f7a', '#a8455f', '#5a6aa8'];
const PALETTE_DARK = ['#5dcaa5', '#e8a06a', '#8fb4e8', '#d79be0', '#e3cb6b', '#7fd0c8', '#f08fa8', '#a9b4f0'];

export function chartPalette(): string[] {
  const dark = document.documentElement.dataset.dark === 'true';
  const c = themeColors();
  const base = dark ? PALETTE_DARK : PALETTE_LIGHT;
  return [c.accent, ...base.filter((x) => x.toLowerCase() !== c.accent.toLowerCase())];
}

// ---------- sanitiser ----------

export interface AssetResolver {
  (src: string): { url: string; blocked?: boolean } | null;
}

/** Turn a link target written in a document into something the page can load. */
export function makeAssetResolver(docPath: string | null): AssetResolver {
  return (src: string) => {
    if (!src) return null;
    if (/^data:image\//i.test(src)) return { url: src };
    if (isRemote(src)) return settings.remoteImages ? { url: src } : { url: '', blocked: true };
    if (/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^[a-z]:[\\/]/i.test(src)) return null;
    const clean = decodeTarget(src.split('#')[0].split('?')[0]);
    const abs = isAbsolute(clean) ? clean : docPath ? join(dirname(docPath), clean) : clean;
    const url = backend().assetUrl(abs);
    return url ? { url } : null;
  };
}

/**
 * The style="…" of a piece of HTML in a document may change how that piece looks, and nothing
 * more. Kept: colours, fonts, spacing, sizes, borders, alignment. Dropped: anything that can
 * place the piece over the app (position: fixed, z-index, transform), fetch from the internet
 * (url(…) in a background, a cursor, a list bullet), or override the app's own rules (!important).
 * Found on 1 Dec 2026: one <div style="position:fixed;inset:0"> in a document covered the whole
 * window, and a background url() called out to a web server although remote pictures were off.
 */
const SAFE_STYLE =
  /^(color|background-color|opacity|font(-[a-z-]+)?|text-(align|align-last|decoration(-[a-z]+)*|indent|transform|shadow|wrap|overflow|underline-offset)|line-height|letter-spacing|word-spacing|white-space(-collapse)?|word-break|overflow-wrap|hyphens|tab-size|vertical-align|direction|unicode-bidi|width|height|min-width|min-height|max-width|max-height|aspect-ratio|box-sizing|margin(-[a-z]+)*|padding(-[a-z]+)*|border(-[a-z]+)*|outline(-[a-z]+)*|box-shadow|display|float|clear|overflow(-x|-y)?|list-style-(type|position)|border-collapse|border-spacing|table-layout|caption-side|empty-cells|gap|row-gap|column-gap|flex(-[a-z]+)*|align-(items|self|content)|justify-(items|self|content)|place-(items|self|content)|order|grid(-[a-z]+)*|columns|column-(count|width|rule(-[a-z]+)?|span|fill)|break-(before|after|inside)|page-break-(before|after|inside)|object-fit|object-position|top|bottom|left|right|position)$/;

function safeStyle(value: string): string {
  const probe = document.createElement('span');
  probe.setAttribute('style', value);
  const keep: string[] = [];
  for (let i = 0; i < probe.style.length; i++) {
    const prop = probe.style[i];
    const val = probe.style.getPropertyValue(prop);
    if (!SAFE_STYLE.test(prop)) continue;
    if (/url\(|image-set|expression|javascript:|\\|var\(|env\(|attr\(/i.test(val)) continue;
    // Maths needs "position: relative" with small offsets; nothing in a document needs more.
    if (prop === 'position' && !/^(relative|static)$/.test(val.trim())) continue;
    keep.push(`${prop}: ${val}`);
  }
  // Offsets only make sense together with "position: relative"; without it they are dropped as well.
  const relative = keep.some((d) => d === 'position: relative');
  return keep.filter((d) => relative || !/^(top|bottom|left|right):/.test(d)).join('; ');
}

export function sanitizeHtml(html: string, resolve?: AssetResolver): string {
  const clean = DOMPurify.sanitize(html, {
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'base', 'link', 'meta'],
    FORBID_ATTR: ['srcset', 'ping'],
    ALLOW_DATA_ATTR: true,
  });
  const tpl = document.createElement('template');
  tpl.innerHTML = clean;
  tpl.content.querySelectorAll('[style]').forEach((el) => {
    const safe = safeStyle(el.getAttribute('style') ?? '');
    if (safe) el.setAttribute('style', safe);
    else el.removeAttribute('style');
  });
  // Old-style attributes that fetch a picture or run as a link without being a src or an href.
  tpl.content.querySelectorAll('[background], [poster], [lowsrc], [dynsrc]').forEach((el) => {
    for (const a of ['background', 'poster', 'lowsrc', 'dynsrc']) el.removeAttribute(a);
  });
  // A drawing written into the HTML (<svg>): its parts can fetch too, through href (a picture, a
  // shape borrowed from another file) and through url(…) in a fill or a filter. Only what points
  // inside the document itself (#name), or carries its picture with it (data:), stays. Found on
  // 2 Dec 2026: <svg><image href="http://…"> called out although remote pictures were off.
  tpl.content.querySelectorAll('svg *').forEach((el) => {
    for (const name of ['href', 'xlink:href']) {
      const v = el.getAttribute(name);
      if (v === null || el.tagName.toLowerCase() === 'a') continue;
      if (!v.trim().startsWith('#') && !/^data:image\/(png|jpe?g|gif|webp|avif);/i.test(v.trim())) el.removeAttribute(name);
    }
    for (const a of [...el.attributes]) if (/url\(\s*['"]?\s*(?!#)/i.test(a.value)) el.removeAttribute(a.name);
  });
  if (!resolve) return tpl.innerHTML;
  tpl.content.querySelectorAll('img, video, audio, source').forEach((el) => {
    const src = el.getAttribute('src');
    if (!src) return;
    const r = resolve(src);
    if (!r || r.blocked) {
      el.removeAttribute('src');
      el.setAttribute('data-blocked-src', src);
      if (el.tagName === 'IMG') el.setAttribute('alt', (el.getAttribute('alt') ?? '') + ' (remote image blocked)');
    } else {
      el.setAttribute('src', r.url);
    }
  });
  tpl.content.querySelectorAll('a[href]').forEach((a) => {
    a.setAttribute('rel', 'noopener noreferrer');
  });
  return tpl.innerHTML;
}

// ---------- maths ----------

const mathCache = new Map<string, string>();

export function renderMath(tex: string, display: boolean): string {
  const key = (display ? 'D' : 'I') + tex;
  let html = mathCache.get(key);
  if (html === undefined) {
    try {
      html = katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false });
    } catch (err: any) {
      html = `<span class="render-error">${String(err?.message ?? err)}</span>`;
    }
    if (mathCache.size > 800) mathCache.clear();
    mathCache.set(key, html);
  }
  return html;
}

// ---------- Mermaid ----------

export type Rendered = { svg: string } | { error: string };

let mermaidLib: Promise<any> | null = null;
let mermaidKey = '';
let mermaidSeq = 0;
let lastMermaidConfig: Record<string, unknown> = {};
const mermaidCache = new Map<string, Rendered>();

async function getMermaid(): Promise<any> {
  if (!mermaidLib) mermaidLib = import('mermaid').then((m) => m.default);
  const mermaid = await mermaidLib;
  const c = themeColors();
  const key = [c.key, c.bg, c.text, c.accent].join('|');
  if (key !== mermaidKey) {
    mermaidKey = key;
    mermaidCache.clear();
    const dark = document.documentElement.dataset.dark === 'true';
    lastMermaidConfig = {
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: 'base',
      darkMode: dark,
      fontFamily: c.fontBody,
      htmlLabels: false,
      flowchart: { htmlLabels: false, curve: 'basis' },
      themeVariables: {
        darkMode: dark,
        background: c.bg,
        primaryColor: c.surface2,
        primaryTextColor: c.text,
        primaryBorderColor: c.muted,
        secondaryColor: c.accentSoft,
        secondaryTextColor: c.text,
        secondaryBorderColor: c.border,
        tertiaryColor: c.surface,
        tertiaryTextColor: c.text,
        tertiaryBorderColor: c.border,
        lineColor: c.muted,
        textColor: c.text,
        mainBkg: c.surface2,
        nodeBorder: c.muted,
        clusterBkg: c.surface,
        clusterBorder: c.border,
        titleColor: c.text,
        edgeLabelBackground: c.bg,
        noteBkgColor: c.accentSoft,
        noteTextColor: c.text,
        noteBorderColor: c.border,
        actorBkg: c.surface2,
        actorBorder: c.muted,
        actorTextColor: c.text,
        signalColor: c.muted,
        signalTextColor: c.text,
        labelBoxBkgColor: c.surface2,
        labelBoxBorderColor: c.border,
        labelTextColor: c.text,
        loopTextColor: c.text,
        activationBkgColor: c.accentSoft,
        activationBorderColor: c.muted,
        pie1: chartPalette()[0],
        pie2: chartPalette()[1],
        pie3: chartPalette()[2],
        pie4: chartPalette()[3],
        pie5: chartPalette()[4],
        pie6: chartPalette()[5],
        pieTitleTextColor: c.text,
        pieSectionTextColor: '#ffffff',
        pieLegendTextColor: c.text,
        pieStrokeColor: c.bg,
        pieOuterStrokeColor: c.border,
        fontFamily: c.fontBody,
        fontSize: '15px',
        xyChart: {
          backgroundColor: 'transparent',
          titleColor: c.text,
          xAxisLabelColor: c.muted,
          xAxisTitleColor: c.text,
          xAxisTickColor: c.border,
          xAxisLineColor: c.border,
          yAxisLabelColor: c.muted,
          yAxisTitleColor: c.text,
          yAxisTickColor: c.border,
          yAxisLineColor: c.border,
          plotColorPalette: chartPalette().join(','),
        },
      },
    };
    mermaid.initialize(lastMermaidConfig);
  }
  return mermaid;
}

/** The themed Mermaid library and its settings, for the on-diagram editor. */
export async function mermaidForCanvas(): Promise<{ mermaid: any; config: Record<string, unknown> }> {
  const mermaid = await getMermaid();
  return { mermaid, config: lastMermaidConfig };
}

export async function renderMermaid(code: string): Promise<Rendered> {
  const mermaid = await getMermaid();
  const hit = mermaidCache.get(code);
  if (hit) return hit;
  let result: Rendered;
  try {
    await mermaid.parse(code);
    const { svg } = await mermaid.render('mmd-' + ++mermaidSeq, code);
    result = { svg };
  } catch (err: any) {
    result = { error: String(err?.message ?? err).split('\n').slice(0, 4).join('\n') };
    document.querySelectorAll('[id^="dmmd-"], body > [id^="mmd-"]').forEach((n) => n.remove());
  }
  if (mermaidCache.size > 200) mermaidCache.clear();
  mermaidCache.set(code, result);
  return result;
}

export async function checkMermaid(code: string): Promise<string | null> {
  try {
    const mermaid = await getMermaid();
    await mermaid.parse(code);
    return null;
  } catch (err: any) {
    return String(err?.message ?? err).split('\n')[0];
  }
}

// ---------- Graphviz ----------

let vizLib: Promise<any> | null = null;

export async function renderGraphviz(dot: string): Promise<Rendered> {
  try {
    if (!vizLib) vizLib = import('@viz-js/viz').then((m) => m.instance());
    const viz = await vizLib;
    const c = themeColors();
    const svg = viz.renderString(dot, {
      format: 'svg',
      graphAttributes: { bgcolor: 'transparent', fontname: 'Helvetica', fontcolor: c.text, color: c.border },
      nodeAttributes: { color: c.muted, fontcolor: c.text, fontname: 'Helvetica' },
      edgeAttributes: { color: c.muted, fontcolor: c.muted, fontname: 'Helvetica' },
    });
    return { svg: DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } }) };
  } catch (err: any) {
    return { error: String(err?.message ?? err).split('\n')[0] };
  }
}

// ---------- Vega-Lite charts ----------

let vegaLib: Promise<{ embed: any; interpreter: any; vega: any }> | null = null;

function loadVega() {
  if (!vegaLib) {
    vegaLib = Promise.all([import('vega-embed'), import('vega-interpreter'), import('vega')]).then(([e, i, v]) => ({
      embed: e.default,
      interpreter: i.expressionInterpreter,
      vega: v,
    }));
  }
  return vegaLib;
}

export function chartConfig() {
  const c = themeColors();
  const palette = chartPalette();
  return {
    background: 'transparent',
    font: c.fontBody,
    padding: 8,
    view: { stroke: 'transparent' },
    mark: { color: palette[0] },
    bar: { cornerRadiusEnd: 3 },
    line: { strokeWidth: 2.25 },
    point: { size: 50, filled: true },
    arc: { stroke: c.bg, strokeWidth: 1.5 },
    range: { category: palette, ramp: [c.accentSoft, c.accent] },
    axis: {
      labelColor: c.muted,
      titleColor: c.text,
      gridColor: c.border,
      domainColor: c.border,
      tickColor: c.border,
      labelFontSize: 12,
      titleFontSize: 12.5,
      titleFontWeight: 500,
      labelPadding: 6,
      titlePadding: 10,
    },
    axisX: { grid: false, labelAngle: 0 },
    legend: { labelColor: c.muted, titleColor: c.text, labelFontSize: 12, titleFontSize: 12.5, titleFontWeight: 500 },
    title: { color: c.text, fontSize: 14, fontWeight: 500, anchor: 'start' as const },
  };
}

export async function renderChart(el: HTMLElement, specText: string, docPath: string | null): Promise<string | null> {
  let spec: any;
  try {
    spec = JSON.parse(specText);
  } catch (err: any) {
    return 'Chart JSON is not valid: ' + String(err?.message ?? err);
  }
  try {
    const { embed, interpreter, vega } = await loadVega();
    if (spec && typeof spec === 'object' && !('width' in spec) && !spec.hconcat && !spec.vconcat && !spec.concat && !spec.facet && !spec.repeat) {
      spec = { width: 'container', height: 260, ...spec };
    }
    const loader = vega.loader();
    const original = loader.load.bind(loader);
    loader.load = async (uri: string, options: any) => {
      if (isRemote(uri)) {
        if (!settings.remoteImages) throw new Error('Remote data is blocked. Allow remote content in Settings to load it.');
        return original(uri, options);
      }
      const clean = decodeTarget(uri);
      const abs = isAbsolute(clean) ? clean : docPath ? join(dirname(docPath), clean) : clean;
      const f = await backend().readText(abs);
      return f.text;
    };
    loader.sanitize = async (uri: string) => ({ href: uri });
    el.textContent = '';
    await embed(el, spec, {
      actions: false,
      renderer: 'svg',
      ast: true,
      expr: interpreter,
      config: chartConfig(),
      loader,
      tooltip: true,
    });
    return null;
  } catch (err: any) {
    return String(err?.message ?? err).split('\n')[0];
  }
}

/** Render a chart to an SVG string (used for export). */
export async function chartToSvg(specText: string, docPath: string | null): Promise<Rendered> {
  const holder = document.createElement('div');
  holder.style.cssText = 'position:absolute;left:-9999px;top:0;width:720px';
  document.body.appendChild(holder);
  try {
    const err = await renderChart(holder, specText, docPath);
    if (err) return { error: err };
    const svg = holder.querySelector('svg');
    return svg ? { svg: svg.outerHTML } : { error: 'Chart did not render.' };
  } finally {
    holder.remove();
  }
}
