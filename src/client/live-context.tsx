import { useId, useState, useSyncExternalStore, type ComponentType } from 'react'
import type { ChatNode, ChatNodeViewProps, ChatNodeStore, ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { PrefsStore } from './prefs.js'
import type { EntryLike, SlotsLike } from './mirror.js'

const SLOT = 'conversation.chat.node'
type HeaderProps = ChatNodeViewProps<'turn-process'>
type ContextProps = ChatNodeViewProps<'context'>
type ChatEntry = EntryLike & { options: { key?: string } }

/**
 * The assistant's first visible chunk anchors the whole live message. Later
 * context rows can therefore end up after its response. Use the existing
 * turn header (empty until the turn closes) for the live disclosure instead.
 * The host still owns all nodes, their order, and the completed transcript.
 */
function renderers(header: ChatEntry, context: ChatEntry) {
  const Header = header.component as ComponentType<HeaderProps>
  const Context = context.component as ComponentType<ContextProps>

  function Notices({ owner, nodes, turn }: { owner: HeaderProps; nodes: ChatNodeStore; turn: number }) {
    // Subscribe only to injections. turnDataSource includes hidden records,
    // so take the actual visible nodes from Chat's turn index for rendering.
    const source = nodes.turnDataSource(turn, 'context')
    useSyncExternalStore(source.subscribe, source.getSnapshot)
    const locations: ChatSnapshot['locations'] = owner.useChat((snapshot: ChatSnapshot) => snapshot.locations)
    const records = locations.getTurn(turn).map(key => nodes.get(key))
      .filter((node): node is ChatNode<'context'> => node?.kind === 'context' && node.visibility !== 'hidden')
    const [expanded, setExpanded] = useState(false)
    const id = useId()
    if (!records.length) return null
    return <div className="dsha-live-context">
      <button type="button" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(value => !value)}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.35"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m8 1.75 6.5 3.5L8 8.75 1.5 5.25 8 1.75ZM1.5 8.4 8 12l6.5-3.6M1.5 11.4 8 15l6.5-3.6"/>
        </svg>
        <span>{owner.t('message.stepProcess.done.context')}</span>
        <span className="dsha-live-count">{records.length}</span>
        <svg className="dsha-live-chevron" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>
      <div id={id} className="dsha-live-items" hidden={!expanded}>
        {expanded && records.map(node => <Context {...owner} key={node.key} node={node}/>)}
      </div>
    </div>
  }

  // The timeline can close without replacing an already-mounted context
  // node. Select only the store identity and the open/closed boundary here.
  function Active({ owner, turn }: { owner: HeaderProps | ContextProps; turn: number }) {
    const nodes = owner.useChat((snapshot: ChatSnapshot) => {
      if (snapshot.timeline.turns.get(turn)?.status !== 'open' || !snapshot.nodes.turnDataSource || !snapshot.locations?.getTurn) return
      if (!snapshot.nodes.turnDataSource(turn, 'turn-process').getSnapshot().length) return
      return snapshot.nodes
    })
    if (owner.node.kind === 'context') {
      return nodes ? <span hidden data-dsha-context-moved="" /> : <Context {...owner as ContextProps}/>
    }
    if (!nodes) return <Header {...owner as HeaderProps}/>
    return <Notices key={JSON.stringify([owner.sessionId, turn])} owner={owner as HeaderProps} nodes={nodes} turn={turn}/>
  }

  return function LiveNode(props: HeaderProps | ContextProps) {
    const location = props.node.location
    if (typeof props.useChat === 'function' && (location.kind === 'step' || location.kind === 'turn')
      && location.turn.status === 'open') {
      return <Active owner={props} turn={location.turn.turn}/>
    }
    return props.node.kind === 'context' ? <Context {...props as ContextProps}/> : <Header {...props as HeaderProps}/>
  }
}

/** Shadow only the stock, locale-only pair. Leave custom renderers alone,
 * including ones installed after us, and release both shadows together. */
export function followLiveContext(slots: SlotsLike, prefs: PrefsStore): () => void {
  let current: { header: ChatEntry; context: ChatEntry; component: unknown } | undefined
  let disposers: (() => void)[] = []
  let stopped = false
  const clear = () => {
    for (const dispose of disposers.splice(0).reverse()) dispose()
    current = undefined
  }
  const sync = () => {
    if (stopped) return
    if (!prefs.getSnapshot().liveContext) return clear()
    const entries = slots.entries(SLOT) as readonly ChatEntry[]
    const find = (key: string) => entries.find(entry => entry.options.key === key && entry.component !== current?.component)
    const header = find('turn-process')
    const context = find('context')
    if (current && current.header === header && current.context === context) return
    clear()
    if (!header || !context || [header, context].some(entry => (entry.options.priority ?? 0) !== 0
      || entry.locale !== 'chat' || entry.inject || entry.children || entry.store)) return
    const component = renderers(header, context)
    current = { header, context, component }
    try {
      for (const key of ['turn-process', 'context']) {
        disposers.push(slots.register({ name: SLOT, key, priority: -1, locale: 'chat' }, component))
      }
    } catch (error) {
      clear()
      console.warn('[dsh-appearance] using the default context rows', error)
    }
  }
  const unsubscribe = slots.subscribe(SLOT, sync)
  const unwatch = prefs.subscribe(sync)
  queueMicrotask(sync)
  return () => { stopped = true; unsubscribe(); unwatch(); clear() }
}
