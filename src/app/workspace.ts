// The open folder ("workspace") and the session that is restored on start.

import { backend } from '../backend/api';
import { debounce, emit } from './bus';
import { buildIndex } from './index';
import { active, docs } from './docs';
import { norm } from '../core/path';

export const workspace = {
  folder: null as string | null,
};

export const saveSession = debounce(() => {
  backend()
    .saveSession({
      folder: workspace.folder,
      files: docs.filter((d) => d.path).map((d) => d.path!) as string[],
      active: active()?.path ?? null,
    })
    .catch(() => {});
}, 600);

export async function setFolder(folder: string | null) {
  workspace.folder = folder ? norm(folder) : null;
  emit('workspace:changed');
  rewatch();
  saveSession();
  await buildIndex(workspace.folder);
}

export function rewatch() {
  const extra = docs.filter((d) => d.path).map((d) => d.path!) as string[];
  backend().watch(workspace.folder, extra).catch(() => {});
}
