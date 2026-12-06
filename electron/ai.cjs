// AI providers for the desktop app.
//   - Ollama: a model running on this computer (private, free).
//   - Anthropic: Claude through the official SDK, with the user's own API key.
//   - Other services (Gemini, Groq, OpenRouter, Mistral, Cerebras, OpenAI, xAI,
//     or any OpenAI-compatible address): see ai-compat.cjs.
// Every API key is encrypted with the operating system's key store
// (safeStorage) and never sent back to the page.

const path = require('node:path');
const fs = require('node:fs');
const { safeStorage } = require('electron');
const compat = require('./ai-compat.cjs');

const sdk = require('@anthropic-ai/sdk');
const Anthropic = sdk.Anthropic || sdk.default || sdk;

/** Models on which a server-side fallback is enabled, so a safety decline is retried automatically. */
const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);

const running = new Map();
const keyFile = (dir) => path.join(dir, 'anthropic.key');

function hasKey(dir) {
  return fs.existsSync(keyFile(dir)) || !!process.env.ANTHROPIC_API_KEY || !!process.env.ANTHROPIC_AUTH_TOKEN;
}

async function setKey(dir, key) {
  const k = String(key || '').trim();
  if (!k) {
    await fs.promises.rm(keyFile(dir), { force: true });
    return false;
  }
  if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer cannot encrypt the key, so it was not saved.');
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(keyFile(dir), safeStorage.encryptString(k));
  return true;
}

function client(dir) {
  // A saved key wins. Without one, the SDK looks for its usual credentials
  // (ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, or an `ant auth login` profile).
  if (fs.existsSync(keyFile(dir))) {
    const apiKey = safeStorage.decryptString(fs.readFileSync(keyFile(dir)));
    return new Anthropic({ apiKey });
  }
  return new Anthropic();
}

function explain(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'The Anthropic API key was not accepted. Check it in Settings.';
  if (err instanceof Anthropic.PermissionDeniedError) return 'This API key is not allowed to use that model.';
  if (err instanceof Anthropic.NotFoundError) return 'That model was not found. Pick another one in Settings.';
  if (err instanceof Anthropic.RateLimitError) return 'Too many requests for now. Wait a moment and try again.';
  if (err instanceof Anthropic.BadRequestError) return 'The request was not accepted: ' + err.message;
  if (err instanceof Anthropic.APIConnectionError) return 'Could not reach Anthropic. Check the internet connection.';
  if (err instanceof Anthropic.APIError) return `Anthropic answered with an error (${err.status}): ${err.message}`;
  return String((err && err.message) || err);
}

/**
 * Programs on this computer that serve models the OpenAI way, besides Ollama, at the address
 * each uses unless told otherwise (6 Dec 2026, the owner: "does local select all the providers
 * like LM Studio if installed?"). "This computer" lists the models of every one that is running;
 * a model of one of them is named "<program>::<model>", an Ollama model by its own name.
 */
const LOCAL_PROGRAMS = [
  { id: 'lmstudio', name: 'LM Studio', base: 'http://localhost:1234/v1' },
  { id: 'jan', name: 'Jan', base: 'http://localhost:1337/v1' },
  { id: 'gpt4all', name: 'GPT4All', base: 'http://localhost:4891/v1' },
  { id: 'llamacpp', name: 'llama.cpp', base: 'http://localhost:8080/v1' },
];
const localOf = (model) => {
  const m = /^([a-z0-9]+)::(.+)$/.exec(String(model || ''));
  const program = m && LOCAL_PROGRAMS.find((p) => p.id === m[1]);
  return program ? { program, model: m[2] } : null;
};

async function localModels(baseUrl) {
  // Each asked at once, none waited on for more than a moment: a program not running answers nothing.
  const ollama = fetch(String(baseUrl || 'http://localhost:11434').replace(/\/$/, '') + '/api/tags', { signal: AbortSignal.timeout(1500) })
    .then((r) => (r.ok ? r.json() : { models: [] }))
    .then((j) => (j.models || []).map((m) => m.name).filter((name) => !/embed/i.test(name)).sort())
    .catch(() => []);
  const others = LOCAL_PROGRAMS.map((p) =>
    fetch(p.base + '/models', { signal: AbortSignal.timeout(1200) })
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((j) => (Array.isArray(j) ? j : j.data || j.models || []).map((m) => (typeof m === 'string' ? m : m.id || m.name)).filter((id) => typeof id === 'string' && id && !/embed/i.test(id)).sort().map((id) => `${p.id}::${id}`))
      .catch(() => []),
  );
  // Embedding models cannot hold a conversation, so they are left out of the list.
  return (await Promise.all([ollama, ...others])).flat();
}

async function models(provider, baseUrl, dir) {
  if (provider === 'ollama') return localModels(baseUrl);
  if (provider === 'anthropic') {
    if (!hasKey(dir)) return [];
    try {
      const ids = [];
      for await (const m of client(dir).models.list()) ids.push(m.id);
      return ids;
    } catch (err) {
      throw new Error(explain(err));
    }
  }
  if (compat.isProvider(provider)) return compat.models(provider, baseUrl, dir);
  return [];
}

/** Every service a key can be saved for, with its notes and whether a key is saved. Never includes a key. */
function providers(dir) {
  return [
    {
      id: 'anthropic',
      name: 'Anthropic (Claude)',
      free: false,
      note: 'Paid per use. A Claude subscription does not include API use; the key needs its own credit.',
      keyUrl: 'https://platform.claude.com/settings/keys',
      hasKey: hasKey(dir),
    },
    ...compat.list(dir),
  ];
}

async function setProviderKey(dir, provider, key) {
  if (provider === 'anthropic') return setKey(dir, key);
  return compat.setKey(dir, provider, key);
}

async function start(req, baseUrl, dir, emit) {
  const send = (e) => emit({ id: req.id, ...e });
  if (req.provider === 'ollama') {
    const local = localOf(req.model);
    if (local) return compat.startAt(local.program.base, { name: local.program.name, local: true }, { ...req, model: local.model }, send);
    return startOllama(req, baseUrl, send);
  }
  if (compat.isProvider(req.provider)) return compat.start(req, baseUrl, dir, send);
  if (req.provider !== 'anthropic') return send({ type: 'error', text: 'The AI helper is turned off.' });
  if (!hasKey(dir)) return send({ type: 'error', text: 'No Anthropic API key is saved yet. Add one in Settings.' });

  try {
    const anthropic = client(dir);
    const model = req.model || 'claude-opus-5-5';
    const params = {
      model,
      max_tokens: req.maxTokens || 64000,
      system: req.system,
      messages: req.messages,
    };
    // Streaming keeps long answers from timing out. On the newest models a
    // request declined by a safety check is retried on a fallback model.
    const stream = FALLBACK_MODELS.has(model)
      ? anthropic.beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
      : anthropic.messages.stream(params);
    running.set(req.id, () => stream.abort());
    stream.on('text', (delta) => send({ type: 'delta', text: delta }));
    const final = await stream.finalMessage();
    running.delete(req.id);
    if (final.stop_reason === 'refusal') {
      return send({ type: 'error', text: 'The model declined this request' + (final.stop_details?.explanation ? ': ' + final.stop_details.explanation : '.') });
    }
    if (final.stop_reason === 'max_tokens') send({ type: 'delta', text: '\n\n*(The answer was cut off because it reached the length limit.)*' });
    send({ type: 'done' });
  } catch (err) {
    const aborted = !running.has(req.id) || (err && err.name === 'APIUserAbortError') || err instanceof Anthropic.APIUserAbortError;
    running.delete(req.id);
    if (aborted) send({ type: 'done' });
    else send({ type: 'error', text: explain(err) });
  }
}

async function startOllama(req, baseUrl, send) {
  const controller = new AbortController();
  running.set(req.id, () => controller.abort());
  try {
    const url = String(baseUrl || 'http://localhost:11434').replace(/\/$/, '') + '/api/chat';
    const body = { model: req.model, stream: true, messages: [{ role: 'system', content: req.system }, ...req.messages] };
    // "think: false" asks reasoning models to answer directly, which is far quicker
    // on a home computer. Models that do not know the option get a second try without it.
    const post = (extra) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal, body: JSON.stringify({ ...body, ...extra }) });
    let r = await post({ think: false });
    if (r.status === 400) r = await post({});
    if (!r.ok || !r.body) {
      const detail = await r.text().catch(() => '');
      throw new Error(`Ollama answered ${r.status}. ${detail.slice(0, 200)}`);
    }
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const j = JSON.parse(line);
        if (j.error) throw new Error(j.error);
        if (j.message && j.message.content) send({ type: 'delta', text: j.message.content });
      }
    }
    running.delete(req.id);
    send({ type: 'done' });
  } catch (err) {
    const aborted = controller.signal.aborted;
    running.delete(req.id);
    if (aborted) send({ type: 'done' });
    else send({ type: 'error', text: /fetch failed|ECONNREFUSED/i.test(String(err && err.message)) ? 'Ollama is not running. Start it, then try again.' : String((err && err.message) || err) });
  }
}

function stop(id) {
  const fn = running.get(id);
  running.delete(id);
  if (fn) fn();
  else compat.stop(id);
}

module.exports = { hasKey, setKey, models, start, stop, providers, setProviderKey };
