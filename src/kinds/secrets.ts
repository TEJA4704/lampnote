// Values that look secret: passwords, tokens, keys. The settings sheet hides them until asked,
// and the AI helper leaves them out of what it sends.

/** Names of settings whose values are secret. */
export const SECRET = /pass(word)?|passwd|secret|token|api[_-]?key|apikey|private|credential|auth|access[_-]?key|client[_-]?secret|signing|salt|cookie|session[_-]?key|dsn|connection[_-]?string/i;

// "key: value", "key = value", "KEY=value", "export KEY=value", "- key: value", "\"key\": \"value\",".
const LINE = /^(\s*(?:export\s+)?(?:-\s+)?)(["']?)([A-Za-z_][\w.-]*)\2(\s*[:=]\s*)(.*?)(,?)(\s*)$/;
export const HIDDEN = '(hidden by Lampnote)';

/**
 * The text with the values of secret-looking settings replaced by a marker, line by line, and how
 * many were replaced. Values that are only a reference (${VAR}, an empty value, the start of a block)
 * are left as they are.
 */
export function hideSecrets(text: string): { text: string; hidden: number } {
  let hidden = 0;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 2000 || !SECRET.test(line)) continue;
    const m = LINE.exec(line.replace(/\r$/, ''));
    if (!m || !SECRET.test(m[3])) continue;
    const value = m[5].replace(/\s+[#;].*$/, '').trim();
    if (!value || /^[{[|>]$/.test(value) || /^["']{2}$/.test(value) || /^\$\{?[A-Za-z_][\w]*\}?$/.test(value) || /^(null|none|~|true|false)$/i.test(value)) continue;
    hidden++;
    const quote = /^["']/.test(value) ? value[0] : '';
    lines[i] = `${m[1]}${m[2]}${m[3]}${m[2]}${m[4]}${quote}${HIDDEN}${quote}${m[6]}${m[7]}${line.endsWith('\r') ? '\r' : ''}`;
  }
  return { text: hidden ? lines.join('\n') : text, hidden };
}
