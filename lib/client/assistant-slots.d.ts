import type { SlotsLike } from './mirror.js';
export declare const assistantChildren: {
    readonly "dsh-appearance.reasoning.body": {
        readonly kind: "single";
        readonly scope: "session";
    };
    readonly "dsh-appearance.message.images": {
        readonly kind: "single";
        readonly scope: "session";
    };
};
/** Preserve the host's per-entry binding identity and typed owner signatures. */
export declare function assistantRenderSlot<T extends (...args: never[]) => unknown>(renderSlot: T): T;
/** Mirror all priorities so the renderer still owns single-slot election
 * and fallback. Retain unchanged entries and their session state on reload. */
export declare function mirrorAssistantSlots(slots: SlotsLike): () => void;
