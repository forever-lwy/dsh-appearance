import type { PrefsStore } from './prefs.js';
import type { SlotsLike } from './mirror.js';
/** Only intercept the known Chat contracts. Restore all related renderers
 * together if another plugin replaces one of the entries. */
export declare function followLiveContext(slots: SlotsLike, prefs: PrefsStore): () => void;
