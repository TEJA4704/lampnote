// Loads every optional feature. Each one registers its own commands and panels.

import { registerFolderPanels } from '../ui/panels2';
import { registerSettings } from '../ui/settingsView';
import { registerAi } from './ai';
import { registerCharts } from './charts';
import { registerCompat } from './compat';
import { registerExtras } from './extras';
import { registerMindmap } from './mindmap';
import { registerNotes } from './notes';
import { registerReadAloud } from './readAloud';
import { registerRefactor } from './refactor';
import { registerReview } from './review';
import { registerShare } from './share';
import { registerChanges } from './unread';
import { registerVisuals } from './visuals';

export async function registerFeatures() {
  // Sidebar order: files, outline (core), then these.
  registerChanges();
  registerFolderPanels();
  registerReview();
  await registerNotes();
  registerExtras();

  // Right panel order.
  registerAi();
  registerMindmap();
  registerShare();

  registerRefactor();
  registerReadAloud();
  registerVisuals();
  registerCharts();
  registerCompat();
  registerSettings();
}
