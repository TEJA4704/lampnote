// The settings screen. Few, well-chosen controls: four for text, a handful
// for behaviour, and the AI helper.

import { backend, type AiProviderInfo } from '../backend/api';
import { register } from '../app/commands';
import { defaults, runtime, setSetting, settings, type Settings } from '../app/settings';
import { h, icon } from './dom';
import { openModal, promptDialog, toast } from './overlays';
import { addPack, listPacks, removePack } from './iconPacks';
import { ICON_NAMES } from './icons';
import { modelName } from '../features/aiPicker';
import { applyTheme } from './shell';
import { THEMES } from '../app/themes';
import { ZOOM_STEPS } from './zoom';


let custom: { name: string; dark: boolean }[] = [];

export function setCustomThemes(list: { name: string; dark: boolean }[]) {
  custom = list;
}

function openSettings(section?: string) {
  const m = openModal('Settings', { wide: true });
  m.box.style.width = 'min(940px, 94vw)';
  const body = m.body;

  const sectionEl = (title: string, id: string) => {
    const el = h('div', { class: 'form-section', id: 'set-' + id }, title);
    body.append(el);
    return el;
  };
  const row = (label: string, control: HTMLElement, help?: string) => {
    body.append(h('div', { class: 'form-row' }, h('span', { class: 'lbl' }, label), control, help ? h('div', { class: 'help' }, help) : null));
  };
  const toggle = <K extends keyof Settings>(key: K) => {
    const el = h('input', { type: 'checkbox', class: 'switch', checked: settings[key] as boolean, role: 'switch' });
    el.onchange = () => setSetting(key, el.checked as Settings[K]);
    return h('div', null, el);
  };
  const slider = <K extends keyof Settings>(key: K, min: number, max: number, step: number, fmt: (v: number) => string) => {
    const out = h('span', { style: { minWidth: '62px', textAlign: 'right', color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' } }, fmt(settings[key] as number));
    const el = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(settings[key]) });
    el.oninput = () => {
      out.textContent = fmt(parseFloat(el.value));
      setSetting(key, parseFloat(el.value) as Settings[K]);
    };
    const reset = h('button', { class: 'icon-btn', title: 'Back to the default', 'aria-label': 'Back to the default' }, icon('undo', 14));
    reset.onclick = () => {
      el.value = String(defaults[key]);
      el.dispatchEvent(new Event('input'));
    };
    return h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center' } }, el, out, reset);
  };
  const select = <K extends keyof Settings>(key: K, options: [string, string][]) => {
    const el = h('select', { class: 'field' });
    for (const [v, t] of options) el.append(h('option', { value: v, selected: settings[key] === v }, t));
    el.onchange = () => setSetting(key, el.value as Settings[K]);
    return el;
  };
  const text = <K extends keyof Settings>(key: K, placeholder: string) => {
    const el = h('input', { class: 'field', type: 'text', value: String(settings[key] ?? ''), placeholder });
    el.onchange = () => setSetting(key, el.value.trim() as Settings[K]);
    return el;
  };

  // ----- look -----
  sectionEl('Look', 'look');
  const cards = h('div', { class: 'theme-cards' });
  const drawCards = () => {
    cards.textContent = '';
    const cur = document.documentElement.dataset.theme;
    const all = [...THEMES, ...custom.map((c) => ({ id: c.name, name: c.name, dark: c.dark, bg: 'var(--surface-2)', fg: 'var(--text)', accent: 'var(--accent)', font: 'inherit' }))];
    for (const t of all) {
      const card = h(
        'button',
        { class: 'theme-card' + (cur === t.id ? ' on' : ''), style: { background: 'var(--bg)' }, 'aria-pressed': String(cur === t.id) },
        h('div', { class: 'swatch', style: { background: t.bg, color: t.fg, fontFamily: t.font } }, 'Aa', h('span', { style: { color: t.accent, marginLeft: '6px' } }, '•')),
        t.name,
      );
      card.onclick = () => {
        if (t.dark) setSetting('darkTheme', t.id);
        else setSetting('lightTheme', t.id);
        setSetting('appearance', t.dark ? 'dark' : 'light');
        applyTheme();
        drawCards();
        appearance.value = settings.appearance;
      };
      cards.append(card);
    }
  };
  drawCards();
  row('Theme', cards);
  const appearance = select('appearance', [
    ['auto', 'Follow Windows (light by day, dark at night)'],
    ['light', 'Always light'],
    ['dark', 'Always dark'],
  ]) as HTMLSelectElement;
  appearance.addEventListener('change', () => setTimeout(drawCards, 0));
  row('Light or dark', appearance, 'With "Follow Windows", your last light theme and last dark theme are used.');
  // The icons: Lucide (built in) or a pack from the data folder's icon-packs folder.
  const packSel = h('select', { class: 'field', 'aria-label': 'Icon pack' }) as HTMLSelectElement;
  const packInfo = h('div', { class: 'pack-info' });
  const preview = h('div', { class: 'pack-preview', 'aria-hidden': 'true' });
  const removeBtn = h('button', { class: 'btn small', onclick: async () => (await removePack(packSel.value), drawPacks()) }, 'Remove this pack');
  const drawPacks = async () => {
    const packs = await listPacks();
    packSel.textContent = '';
    for (const p of packs) packSel.append(h('option', { value: p.id, selected: settings.iconPack === p.id, disabled: !!p.problem }, p.problem ? `${p.name} (cannot be used)` : p.builtIn ? `${p.name} (built in)` : p.name));
    const cur = packs.find((p) => p.id === settings.iconPack) ?? packs[0];
    packInfo.textContent = [cur.author, cur.license ? `${cur.license} licence` : '', cur.id !== 'lucide' && cur.count && cur.count < ICON_NAMES.length ? `${cur.count} icons, the rest drawn by Lucide` : ''].filter(Boolean).join(' · ');
    removeBtn.hidden = !!cur.builtIn;
    preview.replaceChildren(...['folder', 'search', 'settings', 'highlighter', 'pencilLine', 'type', 'comment', 'image', 'signature', 'zoomIn', 'undo', 'trash'].map((n) => icon(n, 18)));
  };
  packSel.onchange = () => {
    setSetting('iconPack', packSel.value);
    setTimeout(drawPacks, 60);
  };
  void drawPacks();
  row(
    'Icons',
    h(
      'div',
      { class: 'pack-row' },
      h('div', { class: 'pack-top' }, packSel, preview),
      packInfo,
      h(
        'div',
        { class: 'pack-actions' },
        h('button', { class: 'btn small', onclick: async () => ((await addPack('file')) && drawPacks()) }, 'Add from a file…'),
        h(
          'button',
          {
            class: 'btn small',
            onclick: async () => {
              const url = await promptDialog('Add an icon pack from a link', 'The address of a Lampnote icon pack (.json), for example a file on GitHub', '');
              if (url && url.trim()) (await addPack({ url: url.trim() })) && drawPacks();
            },
          },
          'Add from a link…',
        ),
        removeBtn,
      ),
    ),
    "One family of icons for the whole app, the PDF bar included. A pack is a file of drawings only; how to make one is in docs/ICON_PACKS.md in Lampnote's repository.",
  );
  const zoomSel = h('select', { class: 'field' });
  for (const z of [...new Set([...ZOOM_STEPS, settings.zoom])].sort((a, b) => a - b)) zoomSel.append(h('option', { value: String(z), selected: settings.zoom === z }, z + '%'));
  zoomSel.onchange = () => setSetting('zoom', parseInt(zoomSel.value, 10));
  row('Zoom', zoomSel, 'Makes everything larger or smaller. 100% is the size Windows asks for on this screen. Also Ctrl+Shift+= and Ctrl+Shift+-, or Ctrl + mouse wheel.');
  row('Text size', slider('fontSize', 13, 24, 1, (v) => v + ' px'), 'The size of the document text only.');
  row('File details in the status bar', toggle('statusDetails'), 'The kind of file, line and column, line endings, encoding and zoom. Off: they show while the pointer is on the status bar.');
  row('Line height', slider('lineHeight', 1.3, 2.1, 0.05, (v) => v.toFixed(2)));
  row(
    'Text width',
    select('textWidth', [
      ['full', 'Fill the window'],
      ['wide', 'Wide column in the centre'],
      ['column', 'Narrow reading column'],
    ]),
    'A column keeps lines shorter, which is easier on the eyes for long reading. Ctrl+Alt+W steps through the three. The narrow column\'s width is set just below.',
  );
  row('Narrow column width', slider('lineWidth', 48, 110, 2, (v) => v + ' letters'));
  row(
    'Tables',
    select('tableStyle', [
      ['grid', 'Boxed cells, as wide as the text'],
      ['lines', 'Thin lines, only as wide as the content'],
    ]),
  );
  row('Paragraph spacing', slider('paragraphSpacing', 0.3, 1, 0.05, (v) => v.toFixed(2)));
  row('Text font', text('fontBody', 'Leave empty to use the theme font'), 'Any font installed on this computer, for example Cambria or Sitka Text.');
  row('Code font', text('fontMono', 'Leave empty to use the theme font'));

  // ----- writing -----
  sectionEl('Writing', 'writing');
  row(
    'Markdown symbols',
    select('syntax', [
      ['hidden', 'Hidden until the cursor is on them'],
      ['dimmed', 'Always shown, dimmed'],
      ['shown', 'Always shown'],
    ]),
  );
  row('Save automatically', toggle('autosave'), 'Saves a moment after you stop typing. Earlier versions are kept under Versions.');
  row('Quiet controls while typing', toggle('calmChrome'), 'The title bar and sidebar fade while you type and return when the mouse moves.');
  row('Spelling check', toggle('spellcheck'));
  row('Grammar check (English)', toggle('grammar'), 'Runs on this computer only. Your text is not sent anywhere.');
  row('Clean up pasted text', toggle('smartPaste'), 'Text from the web, Word or Excel is turned into tidy Markdown.');
  row('Section numbers', toggle('sectionNumbers'));
  row('Show who wrote what', toggle('showAuthorship'), 'Text changed by another program, or written by AI, gets a soft underline.');
  row('Vim keys', toggle('vim'));
  row('Folder for pasted pictures', text('imageFolder', 'assets'), 'Created beside the document. Leave empty to put pictures next to it.');
  row(
    'New files end lines with',
    select('defaultEol', [
      ['lf', 'LF (used by most tools and by Git)'],
      ['crlf', 'CRLF (classic Windows)'],
    ]),
    'Existing files always keep the line endings they already have.',
  );

  // ----- safety -----
  sectionEl('Safety', 'safety');
  row('Load pictures from the internet', toggle('remoteImages'), 'Off by default: a remote picture can tell its server that you opened the file. You can still load one picture at a time by clicking it.');

  // ----- plugins -----
  sectionEl('Plugins', 'plugins');
  if (runtime.safeMode) {
    body.append(h('div', { class: 'help', style: { color: 'var(--muted)' } }, 'Lampnote was started in safe mode: plugins, theme files and your own CSS are off for this run.'));
  } else if (!runtime.plugins.length) {
    body.append(h('div', { class: 'help', style: { color: 'var(--faint)' } }, 'No plugins are installed. A plugin is a folder with a main.js file, placed in the plugins folder ("Open the plugins and themes folder" in the command list).'));
  } else {
    for (const p of runtime.plugins) {
      const el = h('input', { type: 'checkbox', class: 'switch', checked: settings.enabledPlugins.includes(p.name), role: 'switch' });
      el.onchange = () => {
        const next = settings.enabledPlugins.filter((n) => n !== p.name);
        if (el.checked) next.push(p.name);
        setSetting('enabledPlugins', next);
        toast('This takes effect the next time Lampnote starts.');
      };
      row(p.name, h('div', null, el), p.running ? 'Running now.' : 'Off.');
    }
    body.append(
      h(
        'div',
        { class: 'help', style: { color: 'var(--muted)', marginTop: '4px' } },
        'A plugin that is switched on can do everything Lampnote itself can do, including reading and changing your files. Only switch on plugins you wrote or fully trust. To start once without any plugins: Lampnote.exe --safe',
      ),
    );
  }

  // ----- AI -----
  sectionEl('AI helper', 'ai');
  // A model on this computer, or any of several services with your own key.
  // Services with a free tier are listed first and marked as such.
  let services: AiProviderInfo[] = [];
  const service = () => services.find((p) => p.id === settings.aiProvider);
  const needsKey = () => !['off', 'ollama'].includes(settings.aiProvider);
  const addressFor = () => (settings.aiProvider === 'custom' ? settings.aiCustomUrl : settings.ollamaUrl);

  const modelSel = h('select', { class: 'field' });
  const modelNote = h('div', { class: 'help' });
  const loadModels = async () => {
    const forService = settings.aiProvider;
    modelSel.textContent = '';
    modelNote.textContent = '';
    if (forService === 'off') {
      modelSel.append(h('option', { value: '' }, 'AI helper is off'));
      return;
    }
    modelSel.append(h('option', { value: settings.aiModel }, settings.aiModel || 'Looking for models…'));
    let models: string[] = [];
    try {
      models = await backend().aiModels(forService, addressFor());
    } catch (err: any) {
      modelNote.textContent = String(err?.message ?? err);
    }
    if (settings.aiProvider !== forService) return; // another service was picked while this one was answering
    modelSel.textContent = '';
    if (!models.length) {
      modelSel.append(h('option', { value: settings.aiModel }, settings.aiModel || 'No models found'));
      modelNote.textContent ||=
        forService === 'ollama'
          ? 'No models were found on this computer. Start Ollama (and pull a model, for example: ollama pull llama3.2), or LM Studio, Jan, GPT4All or llama.cpp with its local server on, then reopen Settings. Or pick a service with a free tier above; a free key takes a minute to get.'
          : forService === 'custom'
            ? 'Type the address below (and a key, if the service needs one) to list its models.'
            : `Save your ${service()?.name ?? ''} key below to list the models.`;
      if (forService === 'anthropic' && !settings.aiModel) setSetting('aiModel', 'claude-opus-5-5');
      return;
    }
    if (!models.includes(settings.aiModel)) {
      // A model on this computer costs nothing, so the first one is fine. For Claude the default is set.
      // For every other service you choose, because models differ a lot in price.
      if (forService === 'ollama') setSetting('aiModel', models[0]);
      else if (forService === 'anthropic' && models.includes('claude-opus-5-5')) setSetting('aiModel', 'claude-opus-5-5');
      else setSetting('aiModel', '');
    }
    if (!settings.aiModel) modelSel.append(h('option', { value: '', selected: true }, 'Choose a model…'));
    for (const mdl of models) modelSel.append(h('option', { value: mdl, selected: mdl === settings.aiModel }, modelName(mdl)));
  };
  modelSel.onchange = () => {
    setSetting('aiModel', modelSel.value);
    setSetting('aiModelFor', { ...settings.aiModelFor, [settings.aiProvider]: modelSel.value });
  };

  const provider = h('select', { class: 'field' });
  const drawServices = () => {
    provider.textContent = '';
    const opt = (id: string, label: string) => h('option', { value: id, selected: settings.aiProvider === id }, label);
    const group = (label: string, list: AiProviderInfo[]) => {
      if (list.length) provider.append(h('optgroup', { label }, list.map((p) => opt(p.id, p.name + (p.hasKey ? '  ✓ key saved' : '')))));
    };
    provider.append(h('optgroup', { label: 'On this computer' }, opt('ollama', 'A model on this computer (Ollama, LM Studio, Jan, GPT4All, llama.cpp): private, no cost')));
    group('Your own key: free to start', services.filter((p) => p.free === true));
    group('Your own key: paid per use', services.filter((p) => p.free === false));
    group('Other', services.filter((p) => p.free === null));
    provider.append(opt('off', 'Off'));
    // A saved choice this build does not know (for example in the browser test build) still shows.
    if (![...provider.options].some((o) => o.value === settings.aiProvider)) provider.append(opt(settings.aiProvider, settings.aiProvider));
  };

  const about = h('div', { class: 'ai-about' });
  const key = h('input', { class: 'field', type: 'password', placeholder: 'Paste the key here (stored encrypted on this computer)', autocomplete: 'off' });
  const saveKey = h('button', { class: 'btn' }, 'Save key');
  const removeKey = h('button', { class: 'btn' }, 'Remove key');
  const keyHelp = h('div', { class: 'help' });
  const keyRow = h('div', { class: 'form-row' }, h('span', { class: 'lbl' }, 'API key'), h('div', { style: { display: 'flex', gap: '8px' } }, key, saveKey, removeKey), keyHelp);
  const customUrl = text('aiCustomUrl', 'https://example.com/v1');
  customUrl.addEventListener('change', () => loadModels());
  const customRow = h('div', { class: 'form-row' }, h('span', { class: 'lbl' }, 'Service address'), customUrl, h('div', { class: 'help' }, 'The address that ends in /v1 in the service\'s own instructions. http:// is accepted only for a program on this computer.'));
  const ollamaUrl = text('ollamaUrl', 'http://localhost:11434');
  ollamaUrl.addEventListener('change', () => loadModels());
  const ollamaRow = h('div', { class: 'form-row' }, h('span', { class: 'lbl' }, 'Ollama address'), ollamaUrl);

  const drawAbout = () => {
    const p = service();
    about.textContent = '';
    const id = settings.aiProvider;
    keyRow.style.display = needsKey() ? '' : 'none';
    customRow.style.display = id === 'custom' ? '' : 'none';
    ollamaRow.style.display = id === 'ollama' ? '' : 'none';
    removeKey.style.display = p?.hasKey ? '' : 'none';
    if (id === 'off') return;
    if (id === 'ollama') {
      about.append(h('span', { class: 'ai-badge free' }, 'Free and private'), ' Runs on this computer, with Ollama or with LM Studio, Jan, GPT4All or llama.cpp (their local server on, at its usual address). What you send never leaves this computer.');
      return;
    }
    if (!p) return;
    about.append(
      h('span', { class: 'ai-badge ' + (p.free ? 'free' : p.free === false ? 'paid' : '') }, p.free ? 'Free to start' : p.free === false ? 'Paid per use' : 'Your own service'),
      ' ',
      p.note,
      id === 'custom' ? '' : ` What you send to the AI helper goes to ${p.name}.`,
    );
    if (p.free === false) about.append(h('div', { class: 'ai-tip' }, 'Prefer not to pay? The services in the "free to start" group above work the same way with a free key.'));
    if (p.keyUrl) about.append(h('div', null, h('button', { class: 'btn', onclick: () => backend().openExternal(p.keyUrl) }, icon('link', 14), `Get a ${p.name} key`)));
    keyHelp.textContent =
      (p.hasKey ? 'A key is saved. It is encrypted and cannot be shown again; paste a new one to replace it.' : 'Type or paste the key here yourself. It is encrypted on this computer and sent only to this service.') +
      (id === 'anthropic' ? ' If Claude declines a request for safety reasons, the request is retried once on a fallback model automatically.' : '') +
      (id === 'custom' ? ' Leave it empty for a program on this computer that needs no key.' : '');
  };

  const refreshServices = async () => {
    services = await backend().aiProviders().catch(() => []);
    drawServices();
    drawAbout();
  };
  const storeKey = async (value: string) => {
    const id = settings.aiProvider;
    let ok = false;
    try {
      ok = await backend().setAiKey(id, value);
    } catch (err: any) {
      toast(String(err?.message ?? err));
      return;
    }
    key.value = '';
    toast(ok ? 'Key saved. It is encrypted and never shown again.' : backend().kind === 'web' ? 'Keys can only be saved in the desktop app.' : 'Key removed.');
    await refreshServices();
    loadModels();
  };
  saveKey.onclick = () => {
    if (key.value.trim()) storeKey(key.value.trim());
    else toast('Paste a key first. To delete the saved key, use "Remove key".');
  };
  removeKey.onclick = () => storeKey('');
  provider.onchange = () => {
    // Remember the model chosen for the service being left, and bring back the one for the new service.
    const models = { ...settings.aiModelFor, [settings.aiProvider]: settings.aiModel };
    setSetting('aiProvider', provider.value);
    setSetting('aiModelFor', models);
    setSetting('aiModel', models[provider.value] ?? '');
    key.value = '';
    drawAbout();
    loadModels();
  };

  row('Where AI runs', provider, 'Nothing is sent until you ask the AI something. Only a model on this computer keeps your text on this computer.');
  body.append(h('div', { class: 'form-row' }, h('span', { class: 'lbl' }), about));
  body.append(h('div', { class: 'form-row' }, h('span', { class: 'lbl' }, 'Model'), modelSel, modelNote));
  body.append(ollamaRow, customRow, keyRow);
  drawServices();
  drawAbout();
  refreshServices();
  loadModels();

  // ----- export -----
  sectionEl('PDF', 'pdf');
  row('Paper size', select('pdfPageSize', [['A4', 'A4'], ['Letter', 'Letter'], ['A5', 'A5'], ['Legal', 'Legal']]));
  row('Page numbers', toggle('pdfPageNumbers'));

  // ----- advanced -----
  sectionEl('Your own style (CSS)', 'css');
  const css = h('textarea', { class: 'field', rows: 6, spellcheck: false, style: { fontFamily: 'var(--font-mono)', fontSize: '12px' }, value: settings.customCss, placeholder: ':root { --accent: #7a4f9e; }\n.cm-h1 { letter-spacing: -0.02em; }' });
  css.onchange = () => setSetting('customCss', css.value);
  css.addEventListener('keydown', (e) => e.stopPropagation());
  body.append(css, h('div', { class: 'help', style: { color: 'var(--faint)', fontSize: '12px', marginTop: '6px' } }, 'Themes are plain CSS. Whole theme files can be placed in the app\'s "themes" folder.'));

  // ----- the sections listed on the left, and a search over every setting -----
  const content = h('div', { class: 'settings-content' });
  content.append(...[...body.childNodes]);
  const sections = [...content.querySelectorAll<HTMLElement>('.form-section')];
  const find = h('input', { type: 'search', class: 'field settings-find', placeholder: 'Find a setting', 'aria-label': 'Find a setting', spellcheck: false }) as HTMLInputElement;
  const links = sections.map((s) => h('button', { class: 'settings-link', onclick: () => s.scrollIntoView({ block: 'start', behavior: 'smooth' }) }, s.textContent ?? ''));
  const nav = h('nav', { class: 'settings-nav', 'aria-label': 'Sections of the settings' }, find, ...links);
  body.classList.add('settings-layout');
  body.append(nav, content);
  // The section in view is marked in the list.
  const mark = () => {
    const top = body.getBoundingClientRect().top + 40;
    let at = 0;
    sections.forEach((s, i) => s.getBoundingClientRect().top <= top && (at = i));
    links.forEach((l, i) => l.classList.toggle('on', i === at));
  };
  body.addEventListener('scroll', mark, { passive: true });
  setTimeout(mark, 0);
  // A search shows the settings whose name or help has the words, and their sections' titles.
  find.addEventListener('input', () => {
    const q = find.value.trim().toLowerCase();
    let section: HTMLElement | null = null;
    let any = false;
    const shown = new Set<HTMLElement>();
    for (const el of [...content.children] as HTMLElement[]) {
      if (el.classList.contains('form-section')) {
        section = el;
        continue;
      }
      const hit = !q || (el.textContent ?? '').toLowerCase().includes(q);
      el.style.display = hit ? '' : 'none';
      if (hit && section) shown.add(section);
      any ||= hit;
    }
    for (const s of sections) s.style.display = !q || shown.has(s) ? '' : 'none';
    links.forEach((l, i) => (l.style.display = !q || shown.has(sections[i]) ? '' : 'none'));
    content.classList.toggle('nothing-found', !any);
  });
  // The keys are the search's (not the app's shortcuts), but Esc: it empties the search, and
  // with nothing typed it closes Settings as everywhere (it was kept here, and Settings stayed).
  find.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!find.value) return;
      find.value = '';
      find.dispatchEvent(new Event('input'));
      e.preventDefault();
    }
    e.stopPropagation();
  });

  m.foot.append(h('button', { class: 'btn primary', onclick: () => m.close() }, 'Done'));
  if (section) setTimeout(() => document.getElementById('set-' + section)?.scrollIntoView({ block: 'start' }), 30);
  else setTimeout(() => find.focus(), 30);
}

export function registerSettings() {
  register({ id: 'app.settings', title: 'Settings', group: 'App', keys: 'Ctrl+,', run: (section?: string) => openSettings(typeof section === 'string' ? section : undefined) });
}
