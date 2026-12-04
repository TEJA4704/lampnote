// Lampnote's icons: one family everywhere, the app's own buttons and the PDF viewer's bars (until
// 4 Dec 2026 the viewer drew its own, another style beside the app's). The family comes from an
// icon pack. Lucide is built in (soft rounded lines, ISC licence); other packs are files in the
// data folder's icon-packs folder (Settings → Look → Icons), path data only, checked before use.
// A name a pack does not draw is drawn by Lucide.
import {
  ALargeSmall, AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, BookOpen, Bot, Check, ChevronDown, ChevronRight,
  Clock, Code, Columns2, Copy, Download, Eye, File, FileText, Folder, FolderOpen, GitBranch, GitCommitHorizontal,
  Hash, History, Image, Link2, List, ListTree, Maximize2, MessageSquare, Minus, Network, PanelLeft, PanelRight,
  Pencil, Play, Plus, RefreshCw, Search, Settings as SettingsIcon, Sparkles, Square, StickyNote, Table, Tag, Trash2,
  Type, Undo2, Volume2, Waypoints, X, ChartColumn, Presentation, ShieldAlert, Send, CircleStop, Rows2, Menu as MenuIcon,
  Braces, Globe, Pin, Map as MapIcon, Funnel as Filter, Highlighter, ArrowUpDown, Footprints, EyeOff, ChevronLeft, ChevronUp, TextWrap as WrapText, ArrowDownToLine,
  MousePointer2, Signature, Redo2, Save, Lock, Files, SquareDashed, Brush, Command,
  Ruler, RulerDimensionLine, Pentagon, TriangleExclamationPoint, AlignEndHorizontal, AlignCenterVertical, AlignStartVertical,
  AlignCenterHorizontal, AlignEndVertical, AlignStartHorizontal, Book, Crosshair, MessageSquareQuote, ChevronsDown, ChevronsUp,
  Circle, CircleCheck, MoreHorizontal, CopyPlus, ExternalLink, FileOutput, FileInput, FilePlus, Scan, MoveHorizontal,
  RectangleHorizontal, SquareCheck, LayoutTemplate, CircleDot, SquareChevronDown, TextCursorInput, Maximize, Minimize, Group,
  Hand, ArrowLeftRight, TextCursor, Italic, Slash, MoveUpRight, Link, Link2Off, SquareDashedMousePointer, GalleryVerticalEnd,
  RotateCwSquare, RotateCcwSquare, Palette, Paperclip, PencilLine, Pentagon as Polygon, Printer, Replace, RotateCw, RotateCcw,
  Stamp, Camera, Shapes, Strikethrough, Underline, Unlock, SlidersHorizontal, SquarePen, Activity, ZoomIn, ZoomOut,
  ScanSearch, WavesHorizontal, Ungroup, Bold,
} from 'lucide';
import { emit } from '../app/bus';

type Node = readonly (readonly [string, Record<string, string | number | undefined>])[];

/** Lampnote's icon names, each with Lucide's drawing. */
const LUCIDE: Record<string, Node> = {
  // the app's own
  text: ALargeSmall, alignCenter: AlignCenter, alignLeft: AlignLeft, alignRight: AlignRight, down: ArrowDown, up: ArrowUp,
  book: BookOpen, bot: Bot, check: Check, chevDown: ChevronDown, chevRight: ChevronRight, clock: Clock, code: Code,
  columns: Columns2, copy: Copy, download: Download, eye: Eye, file: File, fileText: FileText, folder: Folder,
  folderOpen: FolderOpen, branch: GitBranch, commit: GitCommitHorizontal, hash: Hash, history: History, image: Image,
  link: Link2, list: List, outline: ListTree, expand: Maximize2, comment: MessageSquare, minus: Minus, graph: Network,
  panelLeft: PanelLeft, panelRight: PanelRight, pencil: Pencil, play: Play, plus: Plus, refresh: RefreshCw,
  search: Search, settings: SettingsIcon, sparkles: Sparkles, square: Square, note: StickyNote, table: Table, tag: Tag,
  trash: Trash2, type: Type, undo: Undo2, volume: Volume2, mindmap: Waypoints, x: X, chart: ChartColumn,
  present: Presentation, shield: ShieldAlert, github: GitBranch, send: Send, stop: CircleStop, rows: Rows2, menu: MenuIcon,
  braces: Braces, globe: Globe, pin: Pin, map: MapIcon, filter: Filter, highlighter: Highlighter, split: Columns2, arrowUpDown: ArrowUpDown,
  arrowUp: ArrowUp, arrowDown: ArrowDown, footprints: Footprints, eyeOff: EyeOff, chevLeft: ChevronLeft, chevUp: ChevronUp, wrap: WrapText, follow: ArrowDownToLine,
  pointer: MousePointer2, signature: Signature, redo: Redo2, save: Save, lock: Lock, pages: Files, blackout: SquareDashed, brush: Brush, command: Command,
  // the PDF viewer's (by Lampnote's name: see VIEWER_ICONS)
  ruler: Ruler, distance: RulerDimensionLine, perimeter: Pentagon, area: SquareDashed, alert: TriangleExclamationPoint,
  alignBottom: AlignEndHorizontal, alignCenterH: AlignCenterVertical, alignStart: AlignStartVertical, alignMiddle: AlignCenterHorizontal,
  alignEnd: AlignEndVertical, alignTop: AlignStartHorizontal, bookClosed: Book, calibrate: Crosshair, callout: MessageSquareQuote,
  chevronsDown: ChevronsDown, chevronsUp: ChevronsUp, circle: Circle, circleCheck: CircleCheck, dots: MoreHorizontal,
  duplicate: CopyPlus, externalLink: ExternalLink, fileExport: FileOutput, fileImport: FileInput, filePlus: FilePlus,
  fitPage: Scan, fitWidth: MoveHorizontal, formButton: RectangleHorizontal, formCheckbox: SquareCheck, formDesign: LayoutTemplate,
  formRadio: CircleDot, formSelect: SquareChevronDown, formTextfield: TextCursorInput, fullscreen: Maximize, fullscreenExit: Minimize,
  group: Group, hand: Hand, horizontal: ArrowLeftRight, insertText: TextCursor, italic: Italic, bold: Bold, line: Slash, lineArrow: MoveUpRight,
  linkPlain: Link, linkOff: Link2Off, marquee: SquareDashedMousePointer, pageByPage: GalleryVerticalEnd, pageTurnRight: RotateCwSquare,
  pageTurnLeft: RotateCcwSquare, palette: Palette, paperclip: Paperclip, pencilLine: PencilLine, polygon: Polygon, print: Printer,
  replace: Replace, turnRight: RotateCw, turnLeft: RotateCcw, stamp: Stamp, camera: Camera, shapes: Shapes,
  strikethrough: Strikethrough, underline: Underline, unlock: Unlock, sliders: SlidersHorizontal, widgetEdit: SquarePen,
  zigzag: Activity, zoomIn: ZoomIn, zoomOut: ZoomOut, zoomArea: ScanSearch, squiggly: WavesHorizontal, ungroup: Ungroup,
  singlePage: File, doublePage: Columns2, vertical: ArrowUpDown,
};

/** Lampnote's own drawings in the same style (24 grid, round lines): no Lucide icon says them. */
const OWN: Record<string, string[]> = {
  // Back to the default size: a magnifier with a turning arrow (Tabler's "zoom-reset", MIT).
  zoomDefault: ['M21 21l-6 -6', 'M3.268 12.043a7.017 7.017 0 0 0 6.634 4.957a7.012 7.012 0 0 0 7.043 -6.131a7 7 0 0 0 -5.314 -7.672a7.021 7.021 0 0 0 -8.241 4.403', 'M3 4v4h4'],
  // Edit text: a letter inside the corners of a selection (Tabler's "text-recognition", MIT).
  editText: ['M4 8v-2a2 2 0 0 1 2 -2h2', 'M4 16v2a2 2 0 0 0 2 2h2', 'M16 4h2a2 2 0 0 1 2 2v2', 'M16 20h2a2 2 0 0 0 2 -2v-2', 'M12 16v-7', 'M9 9h6'],
};

/** The PDF viewer's icon names, and Lampnote's name for each (so a pack draws both alike). */
export const VIEWER_ICONS: Record<string, string> = {
  ruler: 'ruler', distance: 'distance', perimeter: 'perimeter', area: 'area', alertTriangle: 'alert',
  alignBottom: 'alignBottom', alignCenter: 'alignCenterH', alignLeft: 'alignStart', alignMiddle: 'alignMiddle', alignRight: 'alignEnd', alignTop: 'alignTop',
  arrowBackUp: 'undo', arrowForwardUp: 'redo', bold: 'bold', book: 'book', book2: 'bookClosed', calibrate: 'calibrate', callout: 'callout',
  check: 'check', chevronDown: 'chevDown', chevronLeft: 'chevLeft', chevronRight: 'chevRight', chevronsDown: 'chevronsDown', chevronsUp: 'chevronsUp',
  circle: 'circle', circleCheck: 'circleCheck', comment: 'comment', copy: 'copy', deviceFloppy: 'save', dots: 'dots', doublePage: 'doublePage',
  download: 'download', duplicate: 'duplicate', externalLink: 'externalLink', eye: 'eye', file: 'file', fileExport: 'fileExport',
  fileImport: 'fileImport', filePlus: 'filePlus', fitToPage: 'fitPage', fitToWidth: 'fitWidth', formButton: 'formButton',
  formCheckbox: 'formCheckbox', formDesign: 'formDesign', formListbox: 'list', formRadio: 'formRadio', formSelect: 'formSelect',
  formTextfield: 'formTextfield', freeText: 'type', fullscreen: 'fullscreen', fullscreenExit: 'fullscreenExit', group: 'group', hand: 'hand',
  highlight: 'highlighter', horizontal: 'horizontal', inkHighlighter: 'brush', insertText: 'insertText', italic: 'italic', line: 'line',
  lineArrow: 'lineArrow', link: 'linkPlain', linkOff: 'linkOff', listTree: 'outline', lock: 'lock', marqueeSelect: 'marquee', menu: 'menu',
  message: 'comment', pageByPage: 'pageByPage', pageRotateClockwise: 'pageTurnRight', pageRotateCounterClockwise: 'pageTurnLeft',
  palette: 'palette', paperclip: 'paperclip', pencilMarker: 'pencilLine', photo: 'image', plus: 'plus', pointer: 'pointer', polygon: 'polygon',
  print: 'print', redact: 'blackout', redactArea: 'marquee', redactCombined: 'blackout', redactionSidebar: 'panelRight', replaceText: 'replace',
  rotateClockwise: 'turnRight', rotateCounterClockwise: 'turnLeft', rubberStamp: 'stamp', rubberStampPlus: 'stamp', save: 'save',
  screenshot: 'camera', search: 'search', send: 'send', settings: 'settings', sidebar: 'panelLeft', signature: 'signature', singlePage: 'singlePage',
  square: 'square', squares: 'shapes', squiggly: 'squiggly', strikethrough: 'strikethrough', text: 'type', trash: 'trash', underline: 'underline',
  ungroup: 'ungroup', unlock: 'unlock', updateScale: 'ruler', vertical: 'vertical', viewSettings: 'sliders', widgetEdit: 'widgetEdit', x: 'x',
  zigzag: 'zigzag', zoomIn: 'zoomIn', zoomInArea: 'zoomArea', zoomOut: 'zoomOut',
  // Lampnote's own, given to the viewer under these names
  zoomDefault: 'zoomDefault', editText: 'editText',
};

/** Every name an icon pack may draw (for pack makers: docs/ICON_PACKS.md). */
export const ICON_NAMES: readonly string[] = [...new Set([...Object.keys(LUCIDE), ...Object.keys(OWN)])].sort();

// ---------------------------------------------------------------- shapes to path data
const n = (v: unknown) => Number(v ?? 0);
const fmt = (v: number) => String(Math.round(v * 1000) / 1000);
function pointsPath(points: string, close: boolean): string {
  const nums = points.trim().split(/[\s,]+/).map(Number);
  let d = '';
  for (let i = 0; i + 1 < nums.length; i += 2) d += `${i ? 'L' : 'M'}${fmt(nums[i])} ${fmt(nums[i + 1])}`;
  return close ? d + 'Z' : d;
}
/** A drawing of Lucide's (paths, circles, rectangles, lines…) as path data alone. */
function toPaths(node: Node): string[] {
  const out: string[] = [];
  for (const [tag, a] of node) {
    if (tag === 'path') out.push(String(a.d));
    else if (tag === 'circle' || tag === 'ellipse') {
      const rx = n(a.r ?? a.rx), ry = n(a.r ?? a.ry), cx = n(a.cx), cy = n(a.cy);
      out.push(`M${fmt(cx - rx)} ${fmt(cy)}a${fmt(rx)} ${fmt(ry)} 0 1 0 ${fmt(2 * rx)} 0a${fmt(rx)} ${fmt(ry)} 0 1 0 ${fmt(-2 * rx)} 0`);
    } else if (tag === 'rect') {
      const x = n(a.x), y = n(a.y), w = n(a.width), h = n(a.height);
      const rx = Math.min(n(a.rx ?? a.ry), w / 2), ry = Math.min(n(a.ry ?? a.rx), h / 2);
      if (rx > 0 || ry > 0) {
        out.push(`M${fmt(x + rx)} ${fmt(y)}h${fmt(w - 2 * rx)}a${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(rx)} ${fmt(ry)}v${fmt(h - 2 * ry)}a${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(-rx)} ${fmt(ry)}h${fmt(-(w - 2 * rx))}a${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(-rx)} ${fmt(-ry)}v${fmt(-(h - 2 * ry))}a${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(rx)} ${fmt(-ry)}z`);
      } else out.push(`M${fmt(x)} ${fmt(y)}h${fmt(w)}v${fmt(h)}h${fmt(-w)}z`);
    } else if (tag === 'line') out.push(`M${fmt(n(a.x1))} ${fmt(n(a.y1))}L${fmt(n(a.x2))} ${fmt(n(a.y2))}`);
    else if (tag === 'polyline' || tag === 'polygon') out.push(pointsPath(String(a.points ?? ''), tag === 'polygon'));
  }
  return out;
}

// ---------------------------------------------------------------- packs
export interface IconPack {
  id: string;
  name: string;
  author?: string;
  license?: string;
  licenseUrl?: string;
  /** Drawn as lines (like Lucide) or filled shapes. */
  style: 'line' | 'fill';
  /** For line packs: the line's width on the 24 grid (default 1.75, as Lucide is drawn here). */
  strokeWidth?: number;
  icons: Record<string, string[]>;
}

export const LUCIDE_PACK = { id: 'lucide', name: 'Lucide', author: 'Lucide contributors', license: 'ISC', licenseUrl: 'https://lucide.dev/license', style: 'line' as const };

/** Path data only: commands and numbers, nothing that could run or reach out. */
const PATH = /^[MmZzLlHhVvCcSsQqTtAa0-9eE+\-.,\s]{1,6000}$/;
/** A pack as read from a file, kept only if it is what it says (else null, with why). */
export function checkPack(raw: unknown, id: string): { pack: IconPack | null; why: string } {
  if (!raw || typeof raw !== 'object') return { pack: null, why: 'It is not an icon pack (not a JSON object).' };
  const o = raw as Record<string, unknown>;
  if (o['lampnote-icon-pack'] !== 1) return { pack: null, why: 'It is not a Lampnote icon pack ("lampnote-icon-pack": 1 is missing).' };
  if (typeof o.name !== 'string' || !o.name.trim() || o.name.length > 60) return { pack: null, why: 'The pack has no name.' };
  if (!o.icons || typeof o.icons !== 'object') return { pack: null, why: 'The pack has no icons.' };
  const icons: Record<string, string[]> = {};
  let count = 0;
  for (const [name, value] of Object.entries(o.icons as Record<string, unknown>)) {
    if (!/^[A-Za-z0-9]{1,40}$/.test(name)) continue;
    const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
    if (!list.length || list.length > 24 || !list.every((d) => typeof d === 'string' && PATH.test(d))) {
      return { pack: null, why: `The drawing of "${name}" is not plain path data, so the pack is not used.` };
    }
    icons[name] = list as string[];
    if (++count > 1000) return { pack: null, why: 'The pack is too large (over 1,000 icons).' };
  }
  if (!count) return { pack: null, why: 'The pack has no icons Lampnote knows.' };
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  const width = Number(o.strokeWidth);
  return {
    pack: {
      id,
      name: o.name.trim(),
      author: str(o.author, 120),
      license: str(o.license, 60),
      licenseUrl: typeof o.licenseUrl === 'string' && /^https:\/\//.test(o.licenseUrl) ? o.licenseUrl.slice(0, 300) : undefined,
      style: o.style === 'fill' ? 'fill' : 'line',
      strokeWidth: width > 0 && width <= 4 ? width : undefined,
      icons,
    },
    why: '',
  };
}

let pack: IconPack | null = null;
export const activePackId = () => pack?.id ?? 'lucide';
export function setIconPack(next: IconPack | null) {
  const before = activePackId();
  pack = next;
  repaintIcons();
  // (Views that draw icons of their own, the PDF viewer, are made again with the new ones.)
  if (activePackId() !== before) emit('icons:changed');
}

interface Drawing {
  paths: string[];
  fill: boolean;
  strokeWidth: number;
}
const cache = new Map<string, string[]>();
function lucidePaths(name: string): string[] | null {
  let got = cache.get(name);
  if (!got) {
    const node = LUCIDE[name];
    got = node ? toPaths(node) : OWN[name] ?? null!;
    if (!got) return null;
    cache.set(name, got);
  }
  return got;
}
/** An icon's drawing: the pack's, else Lucide's (else a plain file). */
export function drawingOf(name: string): Drawing {
  const own = pack?.icons[name];
  if (own) return { paths: own, fill: pack!.style === 'fill', strokeWidth: pack!.strokeWidth ?? 1.75 };
  return { paths: lucidePaths(name) ?? lucidePaths('file')!, fill: false, strokeWidth: 1.75 };
}

const SVG = 'http://www.w3.org/2000/svg';
function paint(svg: SVGElement, name: string) {
  const d = drawingOf(name);
  svg.setAttribute('fill', d.fill ? 'currentColor' : 'none');
  svg.setAttribute('stroke', d.fill ? 'none' : 'currentColor');
  svg.setAttribute('stroke-width', String(d.strokeWidth));
  svg.replaceChildren(
    ...d.paths.map((p) => {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', p);
      return path;
    }),
  );
}
/** An icon as an SVG element, size in pixels. */
export function iconSvg(name: string, size = 16): SVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('data-icon', name);
  svg.classList.add('icon');
  paint(svg, name);
  return svg;
}
/** Every icon on screen drawn again from the pack now chosen. */
export function repaintIcons(root: ParentNode = document) {
  for (const svg of root.querySelectorAll<SVGElement>('svg[data-icon]')) paint(svg, svg.getAttribute('data-icon')!);
}

/** The PDF viewer's icons, drawn by the pack now chosen (its `icons` setting). */
export function viewerIcons(): Record<string, string[] | { paths: string[]; fill: true }> {
  const out: Record<string, string[] | { paths: string[]; fill: true }> = {};
  for (const [viewerName, ours] of Object.entries(VIEWER_ICONS)) {
    const d = drawingOf(ours);
    out[viewerName] = d.fill ? { paths: d.paths, fill: true } : d.paths;
  }
  return out;
}
