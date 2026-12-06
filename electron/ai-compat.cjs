// AI services that speak the "OpenAI-compatible" chat format: Gemini, Groq,
// OpenRouter, Mistral, Cerebras, OpenAI, xAI, and any other service with such
// an address. (Claude is not handled here: it goes through Anthropic's own
// SDK in ai.cjs. A model on this computer goes through Ollama, also in ai.cjs.)
//
// Each key is encrypted with the operating system's key store (safeStorage),
// kept in its own file, sent only to its own service, and never sent back to
// the page.

const path = require('node:path');
const fs = require('node:fs');
const { safeStorage } = require('electron');

/**
 * `free` is true when the service lets a new account send requests without
 * paying (checked November 2026). The limits change often, so the notes name
 * no numbers; `keyUrl` is where a person creates a key.
 */
const PROVIDERS = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyUrl: 'https://aistudio.google.com/apikey',
    free: true,
    note: 'Free tier on some models (Flash, Flash-Lite, Gemini 4 Hydrogen, Gemma), with daily limits; the most capable ones are paid. Use a key from a project without billing: a project on prepaid billing answers nothing once its credit is used up, free models included. On the free tier Google may use what you send to improve its products, so keep private documents away from it.',
  },
  {
    id: 'groq',
    name: 'Groq',
    base: 'https://api.groq.com/openai/v1',
    keyUrl: 'https://console.groq.com/keys',
    free: true,
    note: 'Free tier with limits per minute and per day. Very fast. Runs open models such as Llama.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    base: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/keys',
    free: true,
    note: 'One key for models from many companies. Models whose name ends in ":free" cost nothing, with a small daily limit. They are listed first.',
  },
  {
    id: 'mistral',
    name: 'Mistral',
    base: 'https://api.mistral.ai/v1',
    keyUrl: 'https://console.mistral.ai/api-keys',
    free: false,
    note: 'Paid per use. Since November 2026 the free mode of Mistral covers only its own apps, not the API: a key answers only after you add prepaid credits (pay-as-you-go) or take a plan with API use (Pro, Education or Team).',
  },
  {
    id: 'cerebras',
    name: 'Cerebras',
    base: 'https://api.cerebras.ai/v1',
    keyUrl: 'https://cloud.cerebras.ai',
    free: true,
    note: 'Free tier with a daily limit. Very fast. Runs open models.',
  },
  {
    id: 'openai',
    name: 'OpenAI (the ChatGPT models)',
    base: 'https://api.openai.com/v1',
    keyUrl: 'https://platform.openai.com/api-keys',
    free: false,
    note: 'Paid per use. A ChatGPT subscription does not include API use; the key needs its own credit.',
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    base: 'https://api.x.ai/v1',
    keyUrl: 'https://console.x.ai',
    free: false,
    note: 'Paid per use.',
  },
  {
    id: 'custom',
    name: 'Another service (its address below)',
    base: '',
    keyUrl: '',
    free: null,
    note: 'Any service with an OpenAI-compatible address, for example DeepSeek, Together, or LM Studio on this computer. A key is optional for a program on this computer.',
  },
];

const byId = (id) => PROVIDERS.find((p) => p.id === id);
const running = new Map();
const keyFile = (dir, id) => path.join(dir, 'keys', `${id}.key`);

function hasKey(dir, id) {
  return !!byId(id) && fs.existsSync(keyFile(dir, id));
}

async function setKey(dir, id, key) {
  if (!byId(id)) throw new Error('Unknown AI service.');
  const k = String(key || '').trim();
  if (!k) {
    await fs.promises.rm(keyFile(dir, id), { force: true });
    return false;
  }
  if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer cannot encrypt the key, so it was not saved.');
  await fs.promises.mkdir(path.dirname(keyFile(dir, id)), { recursive: true });
  await fs.promises.writeFile(keyFile(dir, id), safeStorage.encryptString(k));
  return true;
}

function readKey(dir, id) {
  return hasKey(dir, id) ? safeStorage.decryptString(fs.readFileSync(keyFile(dir, id))) : '';
}

const isLocal = (u) => ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);

/** The address requests go to. Built-in services use their fixed address, so a key can only ever reach its own service. */
function baseFor(id, customUrl) {
  const p = byId(id);
  if (!p) throw new Error('Unknown AI service.');
  if (id !== 'custom') return p.base;
  const raw = String(customUrl || '').trim().replace(/\/+$/, '');
  if (!raw) throw new Error('Type the address of the service in Settings → AI helper first.');
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('That address is not a web address. It should look like https://example.com/v1');
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocal(u))) {
    throw new Error('The address must start with https:// (http:// is accepted only for a program on this computer).');
  }
  return raw;
}

function headers(dir, id) {
  const key = readKey(dir, id);
  return { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) };
}

/** A plain sentence for each way a request can fail. */
async function explain(r, provider) {
  let detail = '';
  try {
    const t = await r.text();
    try {
      const j = JSON.parse(t);
      const e = Array.isArray(j) ? j[0]?.error : j.error;
      detail = (typeof e === 'string' ? e : e?.message) || j.message || '';
    } catch {
      detail = t;
    }
  } catch {
    /* no body */
  }
  detail = String(detail).replace(/\s+/g, ' ').slice(0, 240);
  const tail = detail ? ` (${detail})` : '';
  const name = provider.id === 'custom' ? 'The service' : provider.name;
  // Some services answer a wrong key with "400" instead of "401".
  if (r.status === 401 || r.status === 403 || (r.status === 400 && /api[ _-]?key/i.test(detail))) return `${name} did not accept the key. Check it in Settings → AI helper.${tail}`;
  // Two kinds of "402" that say what to do (checked 6 Dec 2026).
  if (provider.id === 'mistral' && (r.status === 402 || /subscription/i.test(detail))) {
    return `Mistral: this account's plan does not include the API (its free mode no longer does). In the Mistral console, add prepaid credits (pay-as-you-go) or choose a plan with API use.${tail}`;
  }
  if (provider.id === 'gemini' && /prepayment credits are depleted/i.test(detail)) {
    return `Google Gemini: this key's project pays in advance and its credit is used up, so nothing answers, free models included. Top it up in Google AI Studio, or make a key in a project without billing to use the free tier.${tail}`;
  }
  if (r.status === 402) return `${name} says this account has no credit left.${tail}`;
  if (r.status === 404) return `${name} does not know that model. Pick another one in Settings → AI helper.${tail}`;
  if (r.status === 429) {
    return provider.free
      ? `${name}: the limit for now is used up. Free tiers allow a set number of requests per minute and per day. Wait a little, or pick another model or service.${tail}`
      : `${name}: too many requests for now, or the account is out of credit. Wait a moment and try again.${tail}`;
  }
  if (r.status >= 500) return `${name} is having trouble right now (${r.status}). Try again in a moment.${tail}`;
  return `${name} answered with an error (${r.status}).${tail}`;
}

// Models that do not answer a chat: pictures, sound, speech, reading scans, filling in code,
// live voice, music, robots, agents of their own (checked against Mistral's and Gemini's lists, 6 Dec 2026).
const NOT_CHAT = /embed|whisper|tts|speech|audio|transcri|image|imagen|dall-e|sora|veo|video|moderation|rerank|guard|aqa|ocr|fim|realtime|(^|[-/])live(-|$)|translate|lyria|nano-banana|genie|robotics|computer-use|deep-research|antigravity|decision/i;

async function models(id, customUrl, dir) {
  const provider = byId(id);
  if (!provider) return [];
  if (id !== 'custom' && !hasKey(dir, id)) return [];
  const base = baseFor(id, customUrl);
  let r;
  try {
    r = await fetch(base + '/models', { headers: headers(dir, id) });
  } catch {
    throw new Error(`Could not reach ${provider.name}. Check the internet connection${id === 'custom' ? ' and the address' : ''}.`);
  }
  if (!r.ok) throw new Error(await explain(r, provider));
  const j = await r.json().catch(() => ({}));
  const list = Array.isArray(j) ? j : j.data || j.models || [];
  // Gemini names its models "models/…": the name alone is what a request takes.
  const ids = [...new Set(list.map((m) => (typeof m === 'string' ? m : m.id || m.name)).filter((s) => typeof s === 'string' && s).map((s) => (id === 'gemini' ? s.replace(/^models\//, '') : s)))];
  const chat = ids.filter((s) => !NOT_CHAT.test(s)).sort((a, b) => a.localeCompare(b));
  // Models that cost nothing come first where the name says so (Gemini: the families of its free tier).
  const isFree = (s) => /:free$/.test(s) || (id === 'gemini' && /flash|hydrogen|gemma/.test(s));
  return [...chat.filter(isFree), ...chat.filter((s) => !isFree(s))];
}

async function start(req, customUrl, dir, send) {
  const provider = byId(req.provider);
  if (!provider) return send({ type: 'error', text: 'The AI helper is turned off.' });
  if (req.provider !== 'custom' && !hasKey(dir, req.provider)) {
    return send({ type: 'error', text: `No key for ${provider.name} is saved yet. Add one in Settings → AI helper.` });
  }
  let base;
  try {
    base = baseFor(req.provider, customUrl);
  } catch (err) {
    return send({ type: 'error', text: String((err && err.message) || err) });
  }
  return stream(base, headers(dir, req.provider), provider, req, send);
}

/** A model of a program on this computer that serves models the OpenAI way (LM Studio, Jan…): no key. */
function startAt(base, program, req, send) {
  return stream(base, { 'Content-Type': 'application/json' }, { id: 'local', name: program.name, free: true, local: true }, req, send);
}

async function stream(base, head, provider, req, send) {
  const controller = new AbortController();
  running.set(req.id, () => controller.abort());
  try {
    // No length limit is sent: each service has its own ceiling and its own name for the setting.
    const body = { model: req.model, stream: true, messages: [{ role: 'system', content: req.system }, ...req.messages] };
    const r = await fetch(base + '/chat/completions', { method: 'POST', headers: head, signal: controller.signal, body: JSON.stringify(body) });
    if (!r.ok || !r.body) throw new Error(await explain(r, provider));

    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let cut = false;
    let refused = '';
    const handle = (line) => {
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') return;
      let j;
      try {
        j = JSON.parse(data);
      } catch {
        return; // a keep-alive or a partial line
      }
      if (j.error) throw new Error(`${provider.name}: ${typeof j.error === 'string' ? j.error : j.error.message || 'the request failed'}`);
      const choice = j.choices && j.choices[0];
      if (!choice) return;
      const delta = choice.delta || {};
      if (typeof delta.content === 'string' && delta.content) send({ type: 'delta', text: delta.content });
      if (typeof delta.refusal === 'string') refused += delta.refusal;
      if (choice.finish_reason === 'length') cut = true;
      if (choice.finish_reason === 'content_filter') refused ||= 'The service blocked this answer.';
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) handle(line);
      }
    }
    if (buf.trim()) handle(buf.trim());
    running.delete(req.id);
    if (refused) return send({ type: 'error', text: `The model declined this request: ${refused}` });
    if (cut) send({ type: 'delta', text: '\n\n*(The answer was cut off because it reached the length limit.)*' });
    send({ type: 'done' });
  } catch (err) {
    const aborted = controller.signal.aborted;
    running.delete(req.id);
    if (aborted) return send({ type: 'done' });
    const msg = String((err && err.message) || err);
    const unreachable = /fetch failed|ECONNREFUSED|ENOTFOUND|network/i.test(msg);
    send({ type: 'error', text: unreachable ? (provider.local ? `${provider.name} is not running. Start it (and its server), then try again.` : `Could not reach ${provider.name}. Check the internet connection.`) : msg });
  }
}

function stop(id) {
  const fn = running.get(id);
  running.delete(id);
  if (fn) fn();
  return !!fn;
}

/** What the Settings screen needs to know about each service. Never includes a key. */
function list(dir) {
  return PROVIDERS.map((p) => ({ id: p.id, name: p.name, free: p.free, note: p.note, keyUrl: p.keyUrl, hasKey: hasKey(dir, p.id) }));
}

module.exports = { PROVIDERS, list, hasKey, setKey, models, start, startAt, stop, isProvider: (id) => !!byId(id) };
