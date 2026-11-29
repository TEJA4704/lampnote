// Read aloud with the voices installed in Windows. The sentence being spoken
// is highlighted and kept in view.

import { Decoration, EditorView } from '@codemirror/view';
import { StateEffect, StateField } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { register } from '../app/commands';
import { active, type Doc } from '../app/docs';
import { setSetting, settings } from '../app/settings';
import { stripInline } from '../core/scan';
import { h, icon } from '../ui/dom';
import { toast } from '../ui/overlays';
import { docLanguage } from './share';

const setSpeaking = StateEffect.define<{ from: number; to: number } | null>();

const speakingField = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setSpeaking)) value = e.value ? Decoration.set([Decoration.mark({ class: 'cm-reading-now' }).range(e.value.from, e.value.to)]) : Decoration.none;
    }
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

interface Piece {
  from: number;
  to: number;
  text: string;
}

function collect(doc: Doc, start: number): Piece[] {
  const state = doc.view.state;
  const tree = syntaxTree(state);
  const pieces: Piece[] = [];
  const seg = 'Segmenter' in Intl ? new (Intl as any).Segmenter(undefined, { granularity: 'sentence' }) : null;
  const skip = new Set(['FencedCode', 'CodeBlock', 'FrontMatter', 'MathBlock', 'HTMLBlock', 'CommentBlock', 'LinkReference']);
  let line = state.doc.lineAt(start);
  for (;;) {
    const raw = line.text;
    if (raw.trim()) {
      let node: any = tree.resolveInner(line.from + Math.min(raw.length, raw.search(/\S/) + 1), -1);
      let blocked = false;
      for (; node; node = node.parent) if (skip.has(node.name)) blocked = true;
      if (!blocked && !/^\s*(\|?\s*:?-{3,}|[-*_]{3,}\s*$)/.test(raw)) {
        const parts: { index: number; segment: string }[] = seg ? [...seg.segment(raw)] : [{ index: 0, segment: raw }];
        for (const p of parts) {
          const from = line.from + p.index;
          const to = from + p.segment.length;
          if (to <= start) continue;
          const spoken = stripInline(p.segment.replace(/^\s*(#{1,6}|[-*+]|\d+[.)]|>)\s+/, '').replace(/\[[ xX]\]\s/, '').replace(/\|/g, ', ')).trim();
          if (spoken) pieces.push({ from: Math.max(from, start), to, text: spoken });
        }
      }
    }
    if (line.number >= state.doc.lines) break;
    line = state.doc.line(line.number + 1);
  }
  return pieces;
}

let bar: HTMLElement | null = null;
let session = 0;

function stop() {
  session++;
  speechSynthesis.cancel();
  bar?.remove();
  bar = null;
  const d = active();
  if (d) d.view.dispatch({ effects: setSpeaking.of(null) });
}

/** The language of the document being read (set when reading starts). */
let readingLang = '';

function pickVoice(): SpeechSynthesisVoice | null {
  const voices = speechSynthesis.getVoices();
  const speaks = (v: SpeechSynthesisVoice, lang: string) => v.lang.toLowerCase().startsWith(lang.toLowerCase().slice(0, 2));
  const chosen = voices.find((v) => v.name === settings.readAloudVoice);
  // A voice you picked is used when it speaks the document's language.
  if (chosen && (!readingLang || speaks(chosen, readingLang))) return chosen;
  return (
    (readingLang ? voices.find((v) => speaks(v, readingLang) && v.localService) ?? voices.find((v) => speaks(v, readingLang)) : undefined) ??
    chosen ??
    voices.find((v) => v.localService && speaks(v, navigator.language)) ??
    voices[0] ??
    null
  );
}

function start() {
  const doc = active();
  if (!doc) return;
  if (!('speechSynthesis' in window)) return toast('Read aloud is not available on this computer.');
  stop();
  doc.handle.setSlot('speaking', speakingField);
  const sel = doc.view.state.selection.main;
  let pieces = collect(doc, sel.from);
  if (!sel.empty) pieces = pieces.filter((p) => p.from < sel.to);
  if (!pieces.length) return toast('Nothing to read from here.');
  readingLang = docLanguage(doc.view.state.doc.toString());
  if (readingLang !== 'en' && !speechSynthesis.getVoices().some((v) => v.lang.toLowerCase().startsWith(readingLang.slice(0, 2)))) {
    toast(`Windows has no voice installed for this document's language (${readingLang}). Add one in Windows Settings → Time & language → Speech.`);
  }
  const mine = ++session;
  let i = 0;
  let paused = false;
  let restarting = false;

  const pauseBtn = h('button', { class: 'icon-btn', title: 'Pause or continue', 'aria-label': 'Pause or continue' }, icon('square'));
  const voiceSel = h('select', { class: 'field', style: { width: '170px', padding: '3px 6px' }, 'aria-label': 'Voice' });
  const fill = () => {
    voiceSel.textContent = '';
    const cur = pickVoice();
    for (const v of speechSynthesis.getVoices()) voiceSel.append(h('option', { value: v.name, selected: v.name === cur?.name }, `${v.name.replace(/^Microsoft /, '')} (${v.lang})`));
  };
  fill();
  speechSynthesis.addEventListener('voiceschanged', fill, { once: true });
  const rate = h('select', { class: 'field', style: { width: '70px', padding: '3px 6px' }, 'aria-label': 'Speed' });
  for (const r of [0.8, 1, 1.2, 1.5, 2]) rate.append(h('option', { value: String(r), selected: r === settings.readAloudRate }, r + '×'));
  bar = h(
    'div',
    { class: 'bubble', style: { left: '50%', bottom: '44px', transform: 'translateX(-50%)', alignItems: 'center', gap: '6px', padding: '5px 8px' }, role: 'toolbar', 'aria-label': 'Read aloud' },
    icon('volume'),
    pauseBtn,
    voiceSel,
    rate,
    h('button', { class: 'icon-btn', title: 'Stop reading', 'aria-label': 'Stop reading', onclick: stop }, icon('x')),
  );
  document.body.append(bar);

  const speak = () => {
    if (mine !== session) return;
    if (i >= pieces.length) return stop();
    const p = pieces[i];
    const u = new SpeechSynthesisUtterance(p.text);
    const voice = pickVoice();
    if (voice) u.voice = voice;
    u.rate = settings.readAloudRate;
    u.onend = () => {
      if (mine !== session || restarting) return;
      i++;
      speak();
    };
    u.onerror = (e) => {
      if (mine === session && !restarting && e.error !== 'interrupted' && e.error !== 'canceled') stop();
    };
    const len = doc.view.state.doc.length;
    doc.view.dispatch({
      effects: [setSpeaking.of({ from: Math.min(p.from, len), to: Math.min(p.to, len) }), EditorView.scrollIntoView(Math.min(p.from, len), { y: 'nearest', yMargin: 120 })],
    });
    speechSynthesis.speak(u);
  };
  const restart = () => {
    restarting = true;
    speechSynthesis.cancel();
    setTimeout(() => {
      restarting = false;
      speak();
    }, 80);
  };
  pauseBtn.onclick = () => {
    paused = !paused;
    if (paused) speechSynthesis.pause();
    else speechSynthesis.resume();
    pauseBtn.classList.toggle('on', paused);
  };
  voiceSel.onchange = () => {
    setSetting('readAloudVoice', voiceSel.value);
    restart();
  };
  rate.onchange = () => {
    setSetting('readAloudRate', parseFloat(rate.value));
    restart();
  };
  speak();
}

export function registerReadAloud() {
  register(
    { id: 'read.aloud', title: 'Read aloud from the cursor (or the selection)', group: 'Read', keys: 'Ctrl+Alt+R', run: start, when: () => !!active() },
    { id: 'read.stop', title: 'Stop reading aloud', group: 'Read', run: stop },
  );
}
