// Every action in the app is a named command. The palette, the menus and the
// keyboard shortcuts all run commands from this one list.

export interface Command {
  id: string;
  title: string;
  group?: string;
  keys?: string;
  run(arg?: any): unknown;
  when?(): boolean;
}

export const commands = new Map<string, Command>();
const keyMap = new Map<string, string>();

export function register(...list: Command[]) {
  for (const c of list) {
    commands.set(c.id, c);
    if (c.keys) for (const k of c.keys.split(',')) keyMap.set(normalizeKeys(k.trim()), c.id);
  }
}

export function run(id: string, arg?: any) {
  const c = commands.get(id);
  if (!c) {
    console.warn('Unknown command', id);
    return;
  }
  if (c.when && !c.when()) return;
  try {
    const r = c.run(arg);
    if (r instanceof Promise) r.catch((err) => reportError(c.title, err));
  } catch (err) {
    reportError(c.title, err);
  }
}

let errorSink: (message: string) => void = (m) => console.error(m);

export function setErrorSink(fn: (message: string) => void) {
  errorSink = fn;
}

export function reportError(what: string, err: unknown) {
  console.error(what, err);
  errorSink(`${what}: ${(err as any)?.message ?? err}`);
}

function normalizeKeys(k: string): string {
  const parts = k.split('+').map((p) => p.trim().toLowerCase());
  const key = parts.pop()!;
  const mods = ['ctrl', 'alt', 'shift'].filter((m) => parts.includes(m));
  return [...mods, key].join('+');
}

export function keyFromEvent(e: KeyboardEvent): string {
  let key = e.key.toLowerCase();
  if (key === ' ') key = 'space';
  if (e.code.startsWith('Digit')) key = e.code.slice(5);
  if (e.code === 'Backslash') key = '\\';
  if (e.code === 'Slash') key = '/';
  if (e.code === 'Period') key = '.';
  if (e.code === 'Comma') key = ',';
  const mods: string[] = [];
  if (e.ctrlKey || e.metaKey) mods.push('ctrl');
  if (e.altKey) mods.push('alt');
  if (e.shiftKey) mods.push('shift');
  return [...mods, key].join('+');
}

/** Returns true when the key press ran a command. */
export function handleKey(e: KeyboardEvent): boolean {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return false;
  const id = keyMap.get(keyFromEvent(e));
  if (!id) return false;
  const c = commands.get(id);
  if (!c || (c.when && !c.when())) return false;
  e.preventDefault();
  e.stopPropagation();
  run(id);
  return true;
}

export function fuzzyScore(query: string, text: string): { score: number; marks: number[] } | null {
  if (!query) return { score: 0, marks: [] };
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  const direct = t.indexOf(q);
  if (direct >= 0) {
    const marks = Array.from({ length: q.length }, (_, i) => direct + i);
    const wordStart = direct === 0 || /[\s/\\._-]/.test(t[direct - 1]);
    return { score: 1000 - direct - (wordStart ? 0 : 40) - text.length * 0.1, marks };
  }
  let ti = 0;
  let score = 0;
  let streak = 0;
  const marks: number[] = [];
  for (let qi = 0; qi < q.length; qi++) {
    const ch = q[qi];
    if (ch === ' ') continue;
    const found = t.indexOf(ch, ti);
    if (found < 0) return null;
    streak = found === ti ? streak + 1 : 0;
    score += 10 + streak * 6 - (found - ti);
    if (found === 0 || /[\s/\\._-]/.test(t[found - 1])) score += 12;
    marks.push(found);
    ti = found + 1;
  }
  return { score: score - text.length * 0.1, marks };
}
