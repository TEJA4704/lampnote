// Reading JSON and XML into trees that remember where every part is written in the file, so
// that a change to one value is made to exactly those characters and nothing else (the file is
// never re-indented or re-ordered, numbers are never rounded, comments stay).

export type NodeType = 'object' | 'array' | 'string' | 'number' | 'bool' | 'null' | 'element' | 'text' | 'comment' | 'other';

export interface TreeNode {
  type: NodeType;
  /** The key in an object, the index in an array, the tag of an element. */
  key: string;
  /** Where the key is written (JSON object members), quotes included. */
  keyFrom?: number;
  keyTo?: number;
  /** Where the value is written. For a container: from its opening bracket to its closing one. */
  from: number;
  to: number;
  /** The whole member: key, value, up to the comma (for removing it cleanly). */
  memberFrom?: number;
  memberTo?: number;
  children?: TreeNode[];
  /** Scalars: the value as text (strings without their quotes). */
  value?: string;
  /** XML: attributes, with where each value is written. */
  attrs?: { name: string; value: string; from: number; to: number }[];
  parent?: TreeNode;
  depth: number;
  /** XML elements: which one of its name this is among its sisters (1 = the first). */
  nth?: number;
}

export class ParseError extends Error {
  constructor(
    message: string,
    public at: number,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------- JSON (with comments and trailing commas allowed)

export function parseJson(text: string): TreeNode {
  let i = 0;
  const n = text.length;
  const skip = () => {
    for (;;) {
      while (i < n && (text.charCodeAt(i) <= 32 || text.charCodeAt(i) === 0xfeff)) i++;
      if (text.startsWith('//', i)) {
        const e = text.indexOf('\n', i);
        i = e < 0 ? n : e + 1;
      } else if (text.startsWith('/*', i)) {
        const e = text.indexOf('*/', i + 2);
        i = e < 0 ? n : e + 2;
      } else return;
    }
  };
  const str = (): string => {
    const from = i;
    if (text[i] !== '"' && text[i] !== "'") throw new ParseError('A text value or key was expected here', i);
    const q = text[i];
    i++;
    while (i < n && text[i] !== q) {
      if (text[i] === '\\') i++;
      i++;
    }
    if (i >= n) throw new ParseError('This text has no closing quote', from);
    i++;
    const raw = text.slice(from, i);
    try {
      return JSON.parse(q === '"' ? raw : '"' + raw.slice(1, -1).replace(/"/g, '\\"') + '"');
    } catch {
      return raw.slice(1, -1);
    }
  };
  const value = (key: string, depth: number, parent?: TreeNode): TreeNode => {
    skip();
    const from = i;
    const c = text[i];
    if (c === '{' || c === '[') {
      const node: TreeNode = { type: c === '{' ? 'object' : 'array', key, from, to: from, children: [], depth, parent };
      const close = c === '{' ? '}' : ']';
      i++;
      let index = 0;
      for (;;) {
        skip();
        if (text[i] === close) {
          i++;
          break;
        }
        if (i >= n) throw new ParseError(`This ${node.type} is not closed`, from);
        const memberFrom = i;
        let child: TreeNode;
        if (node.type === 'object') {
          const keyFrom = i;
          let k: string;
          if (text[i] === '"' || text[i] === "'") k = str();
          else {
            const m = /^[A-Za-z_$][\w$]*/.exec(text.slice(i, i + 200));
            if (!m) throw new ParseError('A key was expected here', i);
            k = m[0];
            i += k.length;
          }
          const keyTo = i;
          skip();
          if (text[i] !== ':') throw new ParseError('A colon was expected after the key', i);
          i++;
          child = value(k, depth + 1, node);
          child.keyFrom = keyFrom;
          child.keyTo = keyTo;
        } else child = value(String(index++), depth + 1, node);
        child.memberFrom = memberFrom;
        skip();
        if (text[i] === ',') {
          i++;
          child.memberTo = i;
        } else child.memberTo = child.to;
        node.children!.push(child);
      }
      node.to = i;
      return node;
    }
    if (c === '"' || c === "'") {
      const v = str();
      return { type: 'string', key, from, to: i, value: v, depth, parent };
    }
    const m = /^(-?(?:0x[\da-f]+|\d+\.?\d*(?:e[-+]?\d+)?|\.\d+(?:e[-+]?\d+)?|Infinity)|NaN|true|false|null)/i.exec(text.slice(i, i + 400));
    if (!m) throw new ParseError('A value was expected here', i);
    i += m[0].length;
    const v = m[0];
    const type: NodeType = v === 'true' || v === 'false' ? 'bool' : v === 'null' ? 'null' : 'number';
    return { type, key, from, to: i, value: v, depth, parent };
  };
  const root = value('', 0);
  skip();
  if (i < n) throw new ParseError('More text after the end of the data', i);
  return root;
}

/** The text to write for a changed JSON value: kept a number, true/false/null or JSON when it reads as one (and was not text), else text in quotes. */
export function jsonText(value: string, wasString: boolean): string {
  if (!wasString) {
    const v = value.trim();
    if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(v) || v === 'true' || v === 'false' || v === 'null') return v;
    if (/^[[{]/.test(v)) {
      try {
        JSON.parse(v);
        return v;
      } catch {
        /* text */
      }
    }
  }
  return JSON.stringify(value);
}

// ---------------------------------------------------------------- XML

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const unescapeXml = (s: string) =>
  s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e] ?? m)));
/**
 * The text to write for a changed XML value. `was` is how the old value was written: an entity
 * the reader does not know (&nbsp;, &copy;, one the file declares itself) is shown as it is
 * written, so it must go back as it was written, not with its "&" escaped a second time.
 */
export const escapeXml = (s: string, attr: boolean, was = '') => {
  let out = s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  out = attr ? out.replace(/"/g, '&quot;').replace(/'/g, '&apos;') : out.replace(/>/g, '&gt;');
  const kept = new Set((was.match(/&\w+;/g) ?? []).filter((e) => !(e.slice(1, -1) in ENTITIES)));
  for (const e of kept) out = out.split('&amp;' + e.slice(1)).join(e);
  return out;
};

export function parseXml(text: string): TreeNode {
  const root: TreeNode = { type: 'element', key: '', from: 0, to: text.length, children: [], depth: 0, attrs: [] };
  const stack: TreeNode[] = [root];
  let i = 0;
  const n = text.length;
  const top = () => stack[stack.length - 1];
  const addText = (from: number, to: number) => {
    const raw = text.slice(from, to);
    const body = raw.trim();
    if (!body) return;
    const t = top();
    // The place of the words only: the line breaks and indenting around them are not part of the
    // value, and a change to the words must leave them as they are.
    const lead = raw.length - raw.trimStart().length;
    t.children!.push({ type: 'text', key: '#text', from: from + lead, to: from + lead + body.length, value: unescapeXml(body), depth: stack.length, parent: t });
  };
  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt < 0) {
      addText(i, n);
      break;
    }
    addText(i, lt);
    if (text.startsWith('<!--', lt)) {
      const e = text.indexOf('-->', lt + 4);
      const end = e < 0 ? n : e + 3;
      top().children!.push({ type: 'comment', key: '#comment', from: lt, to: end, value: text.slice(lt + 4, end - 3).trim(), depth: stack.length, parent: top() });
      i = end;
    } else if (text.startsWith('<![CDATA[', lt)) {
      const e = text.indexOf(']]>', lt);
      const end = e < 0 ? n : e + 3;
      const bodyEnd = e < 0 ? n : e;
      top().children!.push({ type: 'text', key: '#cdata', from: lt + 9, to: bodyEnd, value: text.slice(lt + 9, bodyEnd), depth: stack.length, parent: top() });
      i = end;
    } else if (text.startsWith('<?', lt) || text.startsWith('<!', lt)) {
      const e = text.indexOf('>', lt);
      const end = e < 0 ? n : e + 1;
      top().children!.push({ type: 'other', key: text.startsWith('<?', lt) ? '#instruction' : '#declaration', from: lt, to: end, value: text.slice(lt, end), depth: stack.length, parent: top() });
      i = end;
    } else if (text[lt + 1] === '/') {
      const e = text.indexOf('>', lt);
      const name = text.slice(lt + 2, e < 0 ? n : e).trim();
      // Close up to the matching element (lenient with unclosed ones).
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].key === name) {
          for (let j = stack.length - 1; j >= k; j--) stack[j].to = e < 0 ? n : e + 1;
          stack.length = k;
          break;
        }
      }
      i = e < 0 ? n : e + 1;
    } else {
      // A start tag: name and attributes, each attribute value remembered by place.
      const m = /^<([\w:.-]+)/.exec(text.slice(lt, lt + 300));
      if (!m) {
        addText(lt, lt + 1);
        i = lt + 1;
        continue;
      }
      const node: TreeNode = { type: 'element', key: m[1], from: lt, to: lt, children: [], attrs: [], depth: stack.length, parent: top() };
      let j = lt + m[0].length;
      const re = /\s*([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')|\s*(\/?)>/y;
      let selfClose = false;
      for (;;) {
        re.lastIndex = j;
        const a = re.exec(text);
        if (!a) {
          const e = text.indexOf('>', j);
          j = e < 0 ? n : e + 1;
          selfClose = text[j - 2] === '/';
          break;
        }
        j = re.lastIndex;
        if (a[1]) {
          const vFrom = j - a[2].length + 1;
          node.attrs!.push({ name: a[1], value: unescapeXml(a[3] ?? a[4] ?? ''), from: vFrom, to: j - 1 });
        } else {
          selfClose = a[5] === '/';
          break;
        }
      }
      top().children!.push(node);
      node.to = j;
      if (!selfClose) stack.push(node);
      i = j;
    }
  }
  for (const s of stack.slice(1)) s.to = n;
  return root;
}
