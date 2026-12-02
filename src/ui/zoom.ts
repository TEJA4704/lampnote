// Zoom: makes everything in the window larger or smaller, text and controls
// alike. 100% is the size Windows itself asks for on this screen (Windows'
// own "Scale" setting is applied before the app's zoom, not instead of it).
//
// "Larger text" and "Smaller text" are a different thing: they change only the
// size of the document's text.

import { backend } from '../backend/api';
import { on } from '../app/bus';
import { register } from '../app/commands';
import { setSetting, settings } from '../app/settings';
import { openMenu, promptDialog, toast } from './overlays';

export const ZOOM_MIN = 25;
export const ZOOM_MAX = 300;
/** The sizes offered in menus. Zoom in and Zoom out step through these. */
export const ZOOM_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];
const MENU_STEPS = [25, 50, 75, 90, 100, 110, 125, 150, 175, 200];

export function setZoom(percent: number) {
  const p = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(percent)));
  setSetting('zoom', p);
}

function step(direction: 1 | -1) {
  const cur = settings.zoom;
  const next = direction > 0 ? (ZOOM_STEPS.find((s) => s > cur) ?? ZOOM_MAX) : ([...ZOOM_STEPS].reverse().find((s) => s < cur) ?? ZOOM_MIN);
  setZoom(next);
}

async function askCustom() {
  const v = await promptDialog('Zoom', `Size in percent (${ZOOM_MIN} to ${ZOOM_MAX}). 100 is the normal size.`, String(settings.zoom), 'Set');
  if (v === null) return;
  const n = parseInt(v.replace('%', '').trim(), 10);
  if (!Number.isFinite(n)) return toast('Type a number, for example 125.');
  if (n < ZOOM_MIN || n > ZOOM_MAX) toast(`The zoom can be from ${ZOOM_MIN}% to ${ZOOM_MAX}%; it was set to the nearest.`);
  setZoom(n);
}

/** The small menu behind the "100%" in the status bar. */
export function zoomMenu(x: number, y: number) {
  openMenu(x, y - 14 - (MENU_STEPS.length + 2) * 30, [
    ...MENU_STEPS.map((s) => ({ label: `${s}%`, hint: settings.zoom === s ? '✓' : '', run: () => setZoom(s) })),
    'sep' as const,
    { label: 'Custom…', hint: MENU_STEPS.includes(settings.zoom) ? '' : `${settings.zoom}% ✓`, run: askCustom },
  ]);
}

export function initZoom() {
  const apply = () => backend().setZoom(settings.zoom).catch(() => {});
  if (settings.zoom !== 100) apply();
  on('settings', (key: string) => key === 'zoom' && apply());

  // Ctrl + mouse wheel, as in a web browser.
  let last = 0;
  window.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      // Over the pages of a PDF, a book or a picture, Ctrl + wheel zooms those pages (as in every reader).
      if ((e.target as Element | null)?.closest?.('[data-own-zoom]')) return;
      e.preventDefault();
      const now = Date.now();
      if (now - last < 110) return;
      last = now;
      step(e.deltaY < 0 ? 1 : -1);
    },
    { passive: false, capture: true },
  );

  register(
    { id: 'view.zoomIn', title: 'Zoom in', group: 'View', keys: 'Ctrl+Shift+=', run: () => step(1) },
    { id: 'view.zoomOut', title: 'Zoom out', group: 'View', keys: 'Ctrl+Shift+-', run: () => step(-1) },
    { id: 'view.zoomReset', title: 'Zoom: actual size (100%)', group: 'View', keys: 'Ctrl+Shift+9', run: () => setZoom(100) },
    ...MENU_STEPS.map((s) => ({ id: `view.zoom${s}`, title: `Zoom: ${s}%`, group: 'View', run: () => setZoom(s) })),
    { id: 'view.zoomCustom', title: 'Zoom: custom…', group: 'View', run: askCustom },
    { id: 'view.zoomMenu', title: '_Zoom menu', run: (at?: { x: number; y: number }) => zoomMenu(at?.x ?? window.innerWidth - 120, at?.y ?? window.innerHeight - 30) },
  );
}

export { MENU_STEPS as ZOOM_MENU_STEPS };
