import type { EntryLike, SlotsLike } from './mirror.js'

// A renderSlot binding only renders the children its own entry declared.
// Keep Chat's two session slots live for its assistant-step renderer.
const reasoning = 'dsh-appearance.reasoning.body'
const images = 'dsh-appearance.message.images'
const aliases = new Map([
  ['conversation.chat.reasoning.body', reasoning],
  ['conversation.chat.message.images', images],
])

export const assistantChildren = {
  [reasoning]: { kind: 'single', scope: 'session' },
  [images]: { kind: 'single', scope: 'session' },
} as const

type Dispatch = (key: string, ...args: unknown[]) => unknown
const wrappers = new WeakMap<Dispatch, Dispatch>()

/** Preserve the host's per-entry binding identity and typed owner signatures. */
export function assistantRenderSlot<T extends (...args: never[]) => unknown>(renderSlot: T): T
export function assistantRenderSlot(renderSlot: Dispatch): Dispatch {
  let wrapped = wrappers.get(renderSlot)
  if (!wrapped) {
    wrapped = (key, ...args) => renderSlot(aliases.get(key) ?? key, ...args)
    wrappers.set(renderSlot, wrapped)
  }
  return wrapped
}

/** Mirror all priorities so the renderer still owns single-slot election
 * and fallback. Retain unchanged entries and their session state on reload. */
export function mirrorAssistantSlots(slots: SlotsLike): () => void {
  const stops: (() => void)[] = []
  let stopped = false
  for (const [source, name] of aliases) {
    const copies = new Map<EntryLike, () => void>()
    const sync = () => {
      if (stopped) return
      const entries = slots.entries(source)
      for (const [entry, remove] of copies) {
        if (entries.includes(entry)) continue
        copies.delete(entry)
        remove()
      }
      for (const entry of entries) {
        if (copies.has(entry)) continue
        // Child declarations have a unique owner. Never steal a third-party
        // renderer's descendants or mount it without its dispatch binding.
        if (entry.children && Object.keys(entry.children).length) continue
        const { component, options, ...fields } = entry
        try {
          copies.set(entry, slots.register({ ...fields, name, priority: options.priority }, component))
        } catch (error) {
          console.warn(`[dsh-appearance] could not mirror ${source}`, error)
        }
      }
    }
    const unsubscribe = slots.subscribe(source, sync)
    stops.push(() => {
      unsubscribe()
      for (const remove of copies.values()) remove()
      copies.clear()
    })
    sync()
  }
  return () => {
    if (stopped) return
    stopped = true
    for (const stop of stops) stop()
  }
}
