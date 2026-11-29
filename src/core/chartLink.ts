// How a chart is tied to the table it draws.
//
// The table gets a name on the line above it:      <!-- lampnote:table t4k2x -->
// The chart remembers that name on the line above: <!-- lampnote:chart {"source":"table:t4k2x", …} -->
//
// Documents written before the app was renamed say "patram:" instead. Both
// spellings are read; "lampnote:" is what gets written.
//
// Both are ordinary HTML comments, so every other Markdown program ignores
// them. Because the link is a name and not "the nearest table", a chart can
// never quietly start drawing a different table.

export type ChartKind = 'bar' | 'line' | 'area' | 'point' | 'pie';

export interface ChartLink {
  /** "table:<name>" for a table in the same document. */
  source: string;
  kind: ChartKind;
  engine: 'mermaid' | 'vega-lite';
  x: string;
  y: string[];
  title: string;
  /** What to do with a row that has no number: leave it out, or count it as zero. */
  missing?: 'omit' | 'zero';
}

export const TABLE_ID_LINE = /^[ \t]*<!--\s*(?:lampnote|patram):table\s+([\w-]+)\s*-->[ \t]*$/;
export const CHART_LINK_LINE = /^[ \t]*<!--\s*(?:lampnote|patram):chart\s+(\{.*\})\s*-->[ \t]*$/;

export function parseChartLink(comment: string): ChartLink | null {
  const m = CHART_LINK_LINE.exec(comment.trim());
  if (!m) return null;
  try {
    const link = JSON.parse(m[1]);
    if (!link || typeof link.source !== 'string' || !Array.isArray(link.y)) return null;
    return link as ChartLink;
  } catch {
    return null;
  }
}

export function chartLinkComment(link: ChartLink): string {
  return `<!-- lampnote:chart ${JSON.stringify(link)} -->`;
}

export function tableIdComment(id: string): string {
  return `<!-- lampnote:table ${id} -->`;
}

/** The table name a chart link points at, or null for old links that only held a position. */
export function linkedTableId(link: ChartLink): string | null {
  if (!link.source.startsWith('table:')) return null;
  const id = link.source.slice(6);
  return /^\d+$/.test(id) || !id ? null : id;
}

export function tableIdsIn(text: string): Set<string> {
  const ids = new Set<string>();
  const re = /^[ \t]*<!--\s*(?:lampnote|patram):table\s+([\w-]+)\s*-->[ \t]*$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) ids.add(m[1]);
  return ids;
}

export type ChartLinkStatus = 'linked' | 'missing' | 'unlinked';

export function chartLinkStatus(link: ChartLink, ids: Set<string>): ChartLinkStatus {
  const id = linkedTableId(link);
  if (!id) return 'unlinked';
  return ids.has(id) ? 'linked' : 'missing';
}

export function newTableId(taken: Set<string>): string {
  for (;;) {
    const id = 't' + Math.random().toString(36).slice(2, 7);
    if (!taken.has(id)) return id;
  }
}
