// Background mode, for the automated checks only (LAMPNOTE_BACKGROUND=1, which the probes set):
// the window opens off every screen, never takes the keyboard from what the person at the
// computer is doing, and has no button on the taskbar. It still draws as if it were seen
// (Chromium is told not to slow down a window it thinks is hidden), so pictures, timers and
// screenshots behave as they do on a screen.
//
// The window keeps a position of its own, as if it were on the screen: every position asked of
// it or given to it is moved by one fixed distance, out of sight. So the checks of where and how
// large the window opens, and of what is written down for next time, see the same numbers as
// before. Maximize and full screen are imitated at the size of the main screen, out of sight.

const BACKGROUND = process.env.LAMPNOTE_BACKGROUND === '1';

/** Before the app is ready: a hidden window is not slowed down. */
function prepare(app) {
  if (!BACKGROUND) return;
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
}

/** The window's options in background mode. */
function windowOptions(options) {
  if (!BACKGROUND) return options;
  return { ...options, skipTaskbar: true, show: false, webPreferences: { ...options.webPreferences, backgroundThrottling: false } };
}

/** Move the window out of sight, keeping the numbers it reports as they would be on a screen. */
function hide(win, screen) {
  if (!BACKGROUND) return;
  const displays = screen.getAllDisplays();
  const left = Math.min(...displays.map((d) => d.bounds.x));
  const right = Math.max(...displays.map((d) => d.bounds.x + d.bounds.width));
  // Far enough to the left of every screen for the widest window.
  const shift = left - (right - left) - 400;
  const area = screen.getPrimaryDisplay().workArea;
  const full = screen.getPrimaryDisplay().bounds;
  const out = (b) => ({ ...b, x: b.x + shift });
  const back = (b) => ({ ...b, x: b.x - shift });
  const own = {
    setBounds: win.setBounds.bind(win),
    getBounds: win.getBounds.bind(win),
    getNormalBounds: win.getNormalBounds.bind(win),
    getContentBounds: win.getContentBounds.bind(win),
    setPosition: win.setPosition.bind(win),
    getPosition: win.getPosition.bind(win),
  };
  let maximized = false;
  let fullScreen = false;
  let normal = null; // the bounds before maximize or full screen
  win.setBounds = (b, animate) => {
    const now = own.getBounds();
    own.setBounds(out({ x: b.x ?? now.x - shift, y: b.y ?? now.y, width: b.width ?? now.width, height: b.height ?? now.height }), animate);
  };
  win.getBounds = () => back(own.getBounds());
  win.getContentBounds = () => back(own.getContentBounds());
  win.getNormalBounds = () => (normal && (maximized || fullScreen) ? { ...normal } : back(own.getNormalBounds()));
  win.setPosition = (x, y, animate) => own.setPosition(x + shift, y, animate);
  win.getPosition = () => {
    const [x, y] = own.getPosition();
    return [x - shift, y];
  };
  const enlarge = (to, flag) => {
    if (!maximized && !fullScreen) normal = win.getBounds();
    own.setBounds(out(to));
    if (flag === 'max') maximized = true;
    else fullScreen = true;
  };
  const restore = () => {
    if (normal) own.setBounds(out(normal));
    normal = null;
  };
  win.maximize = () => {
    if (maximized) return;
    enlarge(area, 'max');
    win.emit('maximize');
  };
  win.unmaximize = () => {
    if (!maximized) return;
    maximized = false;
    if (!fullScreen) restore();
    win.emit('unmaximize');
  };
  win.isMaximized = () => maximized;
  win.setFullScreen = (on) => {
    if (on === fullScreen) return;
    if (on) {
      enlarge(full, 'full');
      win.emit('enter-full-screen');
    } else {
      fullScreen = false;
      if (maximized) own.setBounds(out(area));
      else restore();
      win.emit('leave-full-screen');
    }
  };
  win.isFullScreen = () => fullScreen;
  // Shown without taking the keyboard from the person's own window.
  win.show = () => win.showInactive();
  win.focus = () => {};
  // Where it really is (for the checks of this mode itself).
  win.realBounds = () => own.getBounds();
  // Where it starts, before anything else places it.
  own.setBounds(out(own.getBounds()));
}

module.exports = { BACKGROUND, prepare, windowOptions, hide };
