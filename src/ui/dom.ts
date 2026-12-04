// DOM helpers: a small hyperscript function and the icon set.

import {
  createElement as lucide,
  ALargeSmall, AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, BookOpen, Bot, Check, ChevronDown, ChevronRight,
  Clock, Code, Columns2, Copy, Download, Eye, File, FileText, Folder, FolderOpen, GitBranch, GitCommitHorizontal,
  Hash, History, Image, Link2, List, ListTree, Maximize2, MessageSquare, Minus, Network, PanelLeft, PanelRight,
  Pencil, Play, Plus, RefreshCw, Search, Settings as SettingsIcon, Sparkles, Square, StickyNote, Table, Tag, Trash2,
  Type, Undo2, Volume2, Waypoints, X, ChartColumn, Presentation, ShieldAlert, Send, CircleStop, Rows2, Menu as MenuIcon,
  Braces, Globe, Pin, Map as MapIcon, Funnel as Filter, Highlighter, ArrowUpDown, Footprints, EyeOff, ChevronLeft, ChevronUp, TextWrap as WrapText, ArrowDownToLine,
  MousePointer2, Signature, Redo2, Save, Lock, Files, SquareDashed, Brush, Command,
} from 'lucide';

type Child = Node | string | number | null | undefined | false | Child[];

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Record<string, any> | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k in el && k !== 'list' && k !== 'form') (el as any)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

export function append(el: Node, children: Child[]) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
}

export function clear(el: Element) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

const ICONS: Record<string, any> = {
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
};

export function icon(name: string, size = 16): SVGElement {
  const node = ICONS[name] ?? ICONS.file;
  const el = lucide(node) as unknown as SVGElement;
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('stroke-width', '1.75');
  el.setAttribute('aria-hidden', 'true');
  el.classList.add('icon');
  return el;
}

export function iconButton(name: string, title: string, onClick: (e: MouseEvent) => void, cls = ''): HTMLButtonElement {
  return h('button', { class: 'icon-btn ' + cls, title, 'aria-label': title, onclick: onClick }, icon(name));
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function formatTime(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `Today ${time}`;
  const y = new Date(now.getTime() - 86400000);
  if (d.toDateString() === y.toDateString()) return `Yesterday ${time}`;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' }) + ' ' + time;
}
