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

let beforeRun: () => void = () => {};

/**
 * Something to do just before any command runs. The app uses it to store a table cell that is
 * being typed in: Save, Export and the rest must see what is on the screen, not the text from
 * before the cell was opened.
 */
export function setBeforeRun(fn: () => void) {
  beforeRun = fn;
}

let gate: (c: Command) => boolean = () => true;

/** Whether a command can run right now: its own condition, and the app's (Markdown-only commands in a JSON file…). */
export function available(c: Command): boolean {
  return (!c.when || c.when()) && gate(c);
}

export function setCommandGate(fn: (c: Command) => boolean) {
  gate = fn;
}

export function run(id: string, arg?: any) {
  const c = commands.get(id);
  if (!c) {
    console.warn('Unknown command', id);
    return;
  }
  if (!available(c)) return;
  try {
    beforeRun();
  } catch (err) {
    console.error('before a command', err);
  }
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

/**
 * What went wrong, in plain words. Errors from Windows arrive as codes ("EPERM: operation not
 * permitted, open C:\\…") wrapped in the app's own plumbing; nobody should have to read that.
 */
export function plainError(err: unknown): string {
  const raw = String((err as any)?.message ?? err);
  const code = /\b(EPERM|EACCES|EBUSY|ENOSPC|ENOENT|EROFS|EMFILE|ENAMETOOLONG|EISDIR|ENOTDIR|EEXIST)\b/.exec(raw)?.[1];
  switch (code) {
    case 'EPERM':
    case 'EACCES':
      return 'the file is read-only, or Windows does not allow changing it. Your text is still here; File → Save as keeps it under another name.';
    case 'EBUSY':
      return 'another program is using the file. Close it there and save again; your text is still here.';
    case 'ENOSPC':
      return 'the disk is full.';
    case 'EROFS':
      return 'the disk is read-only.';
    case 'ENOENT':
      return 'the file or its folder is no longer there.';
    case 'ENAMETOOLONG':
      return 'the name or path is too long for Windows.';
    case 'EMFILE':
      return 'too many files are open at once. Try again in a moment.';
    case 'EISDIR':
    case 'ENOTDIR':
    case 'EEXIST':
      return 'that name is already taken by a folder or a file.';
  }
  return raw.replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^Error:\s*/, '');
}

export function reportError(what: string, err: unknown) {
  console.error(what, err);
  errorSink(`${what}: ${plainError(err)}`);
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
  // With Shift held these keys report another character ("+" for "=", "_" for "-", "{" for "["),
  // so a shortcut such as Ctrl+Shift+= would never match. The key itself is what the shortcut names.
  const byCode: Record<string, string> = { Equal: '=', Minus: '-', BracketLeft: '[', BracketRight: ']', Backquote: '`', Semicolon: ';', Quote: "'" };
  if (byCode[e.code]) key = byCode[e.code];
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
  if (!c || !available(c)) return false;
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
