// The model switcher of the AI helper: one button that names the service and
// model in use, and opens a small window with every service on the left and
// that service's models on the right. Used under the chat box and in the
// "change this text" dialog, so the model can be switched without a trip to
// Settings.

import { backend, type AiProviderInfo } from '../backend/api';
import { on } from '../app/bus';
import { run } from '../app/commands';
import { setSetting, settings } from '../app/settings';
import { clear, h, icon } from '../ui/dom';

const SHORT: Record<string, string> = {
  ollama: 'This computer',
  anthropic: 'Claude',
  gemini: 'Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  mistral: 'Mistral',
  cerebras: 'Cerebras',
  openai: 'OpenAI',
  xai: 'Grok',
  custom: 'Other service',
};

export const serviceName = (id: string) => SHORT[id] ?? id;
/** Some services prefix every model with "models/"; that part says nothing. */
/** Programs on this computer besides Ollama whose models "This computer" lists (see electron/ai.cjs). */
const LOCAL_PROGRAMS: Record<string, string> = { lmstudio: 'LM Studio', jan: 'Jan', gpt4all: 'GPT4All', llamacpp: 'llama.cpp' };
/** A model's name as a person reads it: a local program's model with the program's name after it. */
export const modelName = (model: string) => {
  const local = /^([a-z0-9]+)::(.+)$/.exec(model);
  if (local && LOCAL_PROGRAMS[local[1]]) return `${local[2]} · ${LOCAL_PROGRAMS[local[1]]}`;
  return model.replace(/^models\//, '');
};

/** What the switcher button says. */
export function currentModelLabel(): string {
  if (settings.aiProvider === 'off') return 'AI is off';
  if (!settings.aiModel) return `${serviceName(settings.aiProvider)} · choose a model`;
  return `${serviceName(settings.aiProvider)} · ${modelName(settings.aiModel)}`;
}

const addressFor = (id: string) => (id === 'custom' ? settings.aiCustomUrl : settings.ollamaUrl);

/** Switch to a service and model, remembering the choice for quick switching later. */
export function chooseModel(provider: string, model: string) {
  const perService = { ...settings.aiModelFor, [settings.aiProvider]: settings.aiModel, [provider]: model };
  const recent = [`${provider}|${model}`, ...settings.aiRecent.filter((r) => r !== `${provider}|${model}`)].slice(0, 5);
  setSetting('aiModelFor', perService);
  setSetting('aiRecent', recent);
  setSetting('aiProvider', provider);
  setSetting('aiModel', model);
}

// The model lists are fetched once per run and per service; "Refresh" asks again.
const modelCache = new Map<string, string[]>();
let closeOpenPicker: (() => void) | null = null;

export function openModelPicker(anchor: HTMLElement) {
  if (closeOpenPicker) {
    closeOpenPicker();
    return;
  }
  let services: AiProviderInfo[] = [];
  let viewing = settings.aiProvider === 'off' ? 'ollama' : settings.aiProvider;
  let filter = '';

  const left = h('div', { class: 'ai-picker-services', role: 'listbox', 'aria-label': 'Where the AI runs' });
  const right = h('div', { class: 'ai-picker-models' });
  const recent = h('div', { class: 'ai-picker-recent' });
  const foot = h(
    'div',
    { class: 'ai-picker-foot' },
    h('button', { class: 'btn small', onclick: () => (close(), run('app.settings', 'ai')) }, icon('settings', 13), 'Keys and services…'),
    h('span', { class: 'grow' }),
    h('button', { class: 'btn small', onclick: () => (close(), setSetting('aiProvider', 'off')) }, 'Turn AI off'),
  );
  const pop = h('div', { class: 'ai-picker', role: 'dialog', 'aria-label': 'Choose the AI model' }, recent, h('div', { class: 'ai-picker-body' }, left, right), foot);

  const close = () => {
    pop.remove();
    window.removeEventListener('mousedown', onDown, true);
    window.removeEventListener('keydown', onKey, true);
    closeOpenPicker = null;
  };
  const onDown = (e: MouseEvent) => {
    const t = e.target as Node;
    if (!pop.contains(t) && !anchor.contains(t)) close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  const pick = (provider: string, model: string) => {
    chooseModel(provider, model);
    close();
  };

  const drawRecent = () => {
    clear(recent);
    const list = settings.aiRecent.map((r) => r.split('|')).filter((r) => r.length === 2 && r[1]);
    if (!list.length) return;
    recent.append(h('span', { class: 'ai-picker-label' }, 'Recent'));
    for (const [p, m] of list) {
      const isCurrent = p === settings.aiProvider && m === settings.aiModel;
      recent.append(h('button', { class: 'chip' + (isCurrent ? ' on' : ''), title: `${serviceName(p)} · ${modelName(m)}`, onclick: () => pick(p, m) }, `${serviceName(p)} · ${modelName(m)}`));
    }
  };

  const tag = (text: string, cls = '') => h('span', { class: 'ai-picker-tag ' + cls }, text);
  const drawServices = () => {
    clear(left);
    const row = (id: string, name: string, tags: HTMLElement[]) =>
      h(
        'button',
        {
          class: 'ai-picker-service' + (id === viewing ? ' on' : '') + (id === settings.aiProvider ? ' current' : ''),
          role: 'option',
          'aria-selected': String(id === viewing),
          dataset: { id },
          onclick: () => {
            viewing = id;
            filter = '';
            drawServices();
            drawModels();
          },
        },
        h('span', { class: 'name' }, name),
        ...tags,
      );
    left.append(row('ollama', 'This computer', [tag('private', 'free')]));
    const group = (label: string, list: AiProviderInfo[]) => {
      if (!list.length) return;
      left.append(h('div', { class: 'ai-picker-label' }, label));
      for (const p of list) left.append(row(p.id, serviceName(p.id) === p.id ? p.name : serviceName(p.id), [p.hasKey ? tag('key saved', 'ok') : p.id === 'custom' ? tag('address') : tag('needs a key')]));
    };
    group('Free to start', services.filter((p) => p.free === true));
    group('Paid per use', services.filter((p) => p.free === false));
    group('Other', services.filter((p) => p.free === null));
  };

  const drawModels = async () => {
    clear(right);
    const id = viewing;
    const info = services.find((p) => p.id === id);
    const needsKey = id !== 'ollama' && id !== 'custom' && !info?.hasKey;
    if (needsKey) {
      right.append(
        h('div', { class: 'ai-picker-note' }, h('b', null, info?.name ?? serviceName(id)), h('div', null, info?.note ?? ''), h('div', null, 'No key is saved for this service yet.')),
        h(
          'button',
          {
            class: 'btn primary',
            onclick: () => {
              // Open Settings with this service chosen, so the key box is the one for it.
              setSetting('aiModelFor', { ...settings.aiModelFor, [settings.aiProvider]: settings.aiModel });
              setSetting('aiProvider', id);
              setSetting('aiModel', settings.aiModelFor[id] ?? '');
              close();
              run('app.settings', 'ai');
            },
          },
          'Add a key…',
        ),
      );
      return;
    }
    const search = h('input', { class: 'field', type: 'text', placeholder: 'Find a model…', value: filter, 'aria-label': 'Find a model' });
    const list = h('div', { class: 'ai-picker-list', role: 'listbox', 'aria-label': 'Models' });
    const refresh = h('button', { class: 'icon-btn', title: 'Ask the service for its list again', 'aria-label': 'Refresh the list' }, icon('refresh', 14));
    right.append(h('div', { class: 'ai-picker-search' }, search, refresh), list);
    const paint = (models: string[]) => {
      clear(list);
      const q = filter.trim().toLowerCase();
      const shownModels = q ? models.filter((m) => m.toLowerCase().includes(q)) : models;
      if (!shownModels.length) {
        list.append(h('div', { class: 'ai-picker-note' }, models.length ? 'No model matches that.' : emptyHint(id)));
        return;
      }
      for (const m of shownModels) {
        const isCurrent = id === settings.aiProvider && m === settings.aiModel;
        list.append(
          h(
            'button',
            { class: 'ai-picker-model' + (isCurrent ? ' on' : ''), role: 'option', 'aria-selected': String(isCurrent), dataset: { model: m }, onclick: () => pick(id, m) },
            h('span', { class: 'name' }, modelName(m)),
            /:free$/.test(m) ? tag('free', 'free') : null,
            isCurrent ? icon('check', 14) : null,
          ),
        );
      }
    };
    const load = async (force: boolean) => {
      if (!force && modelCache.has(id)) return paint(modelCache.get(id)!);
      clear(list);
      list.append(h('div', { class: 'ai-picker-note' }, 'Looking for models…'));
      try {
        const models = await backend().aiModels(id, addressFor(id));
        modelCache.set(id, models);
        if (viewing === id) paint(models);
      } catch (err: any) {
        if (viewing === id) {
          clear(list);
          list.append(h('div', { class: 'ai-picker-note warn' }, String(err?.message ?? err)));
        }
      }
    };
    search.oninput = () => {
      filter = search.value;
      paint(modelCache.get(id) ?? []);
    };
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') (list.querySelector('.ai-picker-model') as HTMLElement | null)?.click();
      if (e.key !== 'Escape') e.stopPropagation();
    });
    refresh.onclick = () => load(true);
    await load(false);
    setTimeout(() => search.focus(), 0);
  };
  const emptyHint = (id: string) =>
    id === 'ollama'
      ? 'No models were found on this computer. Start Ollama (and pull a model, for example: ollama pull llama3.2), or LM Studio, Jan, GPT4All or llama.cpp with its local server on, then press the refresh button. Or pick a service with a free tier on the left.'
      : id === 'custom'
        ? 'No models were listed. Check the address (and the key, if the service needs one) under "Keys and services…".'
        : 'This service listed no models for your key.';

  document.body.appendChild(pop);
  // Sit just above the button, kept inside the window.
  const place = () => {
    const a = anchor.getBoundingClientRect();
    const r = pop.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(a.left, window.innerWidth - r.width - 8)) + 'px';
    const above = a.top - r.height - 6;
    pop.style.top = (above >= 8 ? above : Math.min(a.bottom + 6, window.innerHeight - r.height - 8)) + 'px';
  };
  drawRecent();
  drawServices();
  drawModels().then(place);
  place();
  backend()
    .aiProviders()
    .then((list) => {
      services = list;
      drawServices();
      drawModels().then(place);
      place();
    })
    .catch(() => {});
  setTimeout(() => {
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
  }, 0);
  closeOpenPicker = close;
}

/** The switcher button. It keeps its own text up to date; call `dispose` when its panel goes away. */
export function modelButton(): { el: HTMLButtonElement; dispose(): void } {
  const text = h('span', { class: 'name' });
  const el = h('button', { class: 'ai-model-btn', title: 'Switch the AI service or model', 'aria-haspopup': 'dialog', onclick: () => openModelPicker(el) }, icon('sparkles', 13), text, icon('chevDown', 13));
  // The button names the model alone, to fit a narrow panel; the full "service · model" is in its tooltip.
  const paint = () => {
    text.textContent = settings.aiProvider === 'off' ? 'AI is off' : settings.aiModel ? modelName(settings.aiModel) : 'Choose a model';
    el.title = `${currentModelLabel()}. Click to switch the service or model.`;
  };
  paint();
  const off = on('settings', (k: string) => k.startsWith('ai') && paint());
  return {
    el,
    dispose: () => {
      off();
      closeOpenPicker?.();
    },
  };
}
