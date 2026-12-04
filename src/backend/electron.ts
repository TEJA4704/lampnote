// Desktop backend: every call goes to the Electron main process through the
// small, locked-down bridge that preload.cjs exposes as window.lampnote.

import type { Backend } from './api';

interface Bridge {
  invoke(method: string, ...args: unknown[]): Promise<any>;
  on(channel: string, cb: (...args: any[]) => void): void;
}

export function hasElectron(): boolean {
  return typeof (window as any).lampnote?.invoke === 'function';
}

export function createElectronBackend(): Backend {
  const bridge = (window as any).lampnote as Bridge;
  const call =
    (method: string) =>
    (...args: unknown[]) =>
      bridge.invoke(method, ...args);

  const methods = [
    'init', 'saveSettings', 'saveSession', 'pickFolder', 'pickFiles', 'pickSave', 'readTree', 'listFiles', 'readText',
    'readTexts', 'writeText', 'readBinary', 'writeBinary', 'exists', 'mkdir', 'rename', 'copyFile', 'trash', 'watch',
    'storeGet', 'storeSet', 'historyAdd', 'historyList', 'historyGet', 'openExternal', 'showInFolder', 'setWindow',
    'exportPdf', 'pandoc', 'gitInfo', 'gitShow', 'gitStatus', 'gitLog', 'gitCommit', 'gitSync', 'aiModels', 'aiStart',
    'aiStop', 'setAnthropicKey', 'runCode', 'listPlugins', 'listThemes', 'closeWindow', 'sameBytes', 'historyMove', 'editAction', 'aiProviders', 'setAiKey', 'setZoom',
    'fileStat', 'largeAvailable', 'largeHead', 'largeOpen', 'largeInfo', 'largeRows', 'largeRowRaw', 'largeCell', 'largeFilter', 'largeSort',
    'largeClearView', 'largeStats', 'largeJob', 'largeCancelJob', 'largeSave', 'largeRefresh', 'largeClose',
    'readerOpen', 'readBytes', 'readerSiblings', 'sevenOpen', 'sevenRead', 'sevenClose',
    'pdfAppend', 'pdfWriteNew', 'pdfGoBack', 'pickPdf', 'pdfRangeUrl', 'saveBytesAs',
    'listIconPacks', 'installIconPackFile', 'installIconPackUrl', 'removeIconPack',
  ];
  const api: any = { kind: 'electron' };
  for (const m of methods) api[m] = call(m);

  api.assetUrl = (path: string) => 'local://file/' + encodeURIComponent(path.replace(/\\/g, '/'));
  api.onFsEvent = (cb: any) => bridge.on('fs-event', cb);
  api.onOpenFile = (cb: any) => bridge.on('open-file', cb);
  api.onCommand = (cb: any) => bridge.on('command', cb);
  api.onAiEvent = (cb: any) => bridge.on('ai-event', cb);
  return api as Backend;
}
