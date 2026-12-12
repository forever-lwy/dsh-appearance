import { useId, useState, useSyncExternalStore, type ComponentType } from 'react'
import type { ChatNode, ChatNodeViewProps, ChatNodeStore, ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { PrefsStore } from './prefs.js'
import type { EntryLike, SlotsLike } from './mirror.js'
import { assistantChildren, mirrorAssistantSlots } from './assistant-slots.js'
import { chronologicalAssistant } from './chronological-assistant.js'
import { nativePosition, stepTimeline } from './native-timeline.js'

const SLOT = 'conversation.chat.node'
const CHILDREN = ['conversation.chat.reasoning.body', 'conversation.chat.message.images']
type HeaderProps = ChatNodeViewProps<'turn-process'>
type ContextProps = ChatNodeViewProps<'context'>
type ChatEntry = EntryLike & { options: { key?: string } }

/**
 * The assistant's first visible chunk anchors the whole live message. Later
 * context rows can therefore end up after its response. Use the existing
 * turn header (empty until the turn closes) for the live disclosure instead.
 * The host still owns all nodes, their order, and the completed transcript.
 */
function renderers(header: ChatEntry, context: ChatEntry, chronological: boolean) {
  const Header = header.component as ComponentType<HeaderProps>
  const Context = context.component as ComponentType<ContextProps>
  const positioned = (node: ChatNode<'context'>) =>
    chronological && node.location.kind === 'step' && nativePosition(node) !== undefined

  function NativeNotice(props: ContextProps) {
    const { node } = props
    const moved = props.useChat((snapshot: ChatSnapshot) => {
      const at = node.location
      return at.kind === 'step' && stepTimeline(snapshot, at.turn.turn, at.step.step)?.placed.has(node.key)
    })
    // Until the first assistant chunk arrives a tool can be the only row.
    return moved ? <span hidden data-dsha-context-moved=""/> : <Context {...props}/>
  }

  function Notices({ owner, nodes, turn }: { owner: HeaderProps; nodes: ChatNodeStore; turn: number }) {
    // Subscribe only to injections. turnDataSource includes hidden records,
    // so take the actual visible nodes from Chat's turn index for rendering.
    const source = nodes.turnDataSource(turn, 'context')
    useSyncExternalStore(source.subscribe, source.getSnapshot)
    const locations: ChatSnapshot['locations'] = owner.useChat((snapshot: ChatSnapshot) => snapshot.locations)
    const records = locations.getTurn(turn).map(key => nodes.get(key))
      .filter((node): node is ChatNode<'context'> => node?.kind === 'context' && node.visibility !== 'hidden'
        && !positioned(node as ChatNode<'context'>))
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
    if (props.node.kind === 'context' && positioned(props.node) && typeof props.useChat === 'function') {
      return <NativeNotice {...props as ContextProps}/>
    }
    if (typeof props.useChat === 'function' && (location.kind === 'step' || location.kind === 'turn')
      && location.turn.status === 'open') {
      return <Active owner={props} turn={location.turn.turn}/>
    }
    return props.node.kind === 'context' ? <Context {...props as ContextProps}/> : <Header {...props as HeaderProps}/>
  }
}

/** Only intercept the known Chat contracts. Restore all related renderers
 * together if another plugin replaces one of the entries. */
export function followLiveContext(slots: SlotsLike, prefs: PrefsStore): () => void {
  let current: { header: ChatEntry; context: ChatEntry; assistant?: ChatEntry; own: Set<unknown> } | undefined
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
    const find = (key: string) => entries.find(entry => entry.options.key === key && !current?.own.has(entry.component))
    const header = find('turn-process')
    const context = find('context')
    // A renderer with child slots of its own cannot be mirrored. In that
    // case keep the stock assistant so the active child remains usable.
    const assistant = CHILDREN.some(key => Object.keys(slots.entries(key)[0]?.children ?? {}).length)
      ? undefined : find('assistant-step')
    if (current && current.header === header && current.context === context && current.assistant === assistant) return
    clear()
    if (!header || !context || [header, context].some(entry => (entry.options.priority ?? 0) !== 0
      || entry.locale !== 'chat' || entry.inject || entry.children || entry.store)) return
    const keys = Object.keys(assistant?.children ?? {})
    const compatible = !!assistant && (assistant.options.priority ?? 0) === 0 && assistant.locale === 'chat'
      && !assistant.store && typeof assistant.inject === 'function' && keys.length === 2
      && CHILDREN.every(key => keys.includes(key))
    const component = renderers(header, context, compatible)
    const own = new Set<unknown>([component])
    current = { header, context, assistant, own }
    try {
      if (compatible) {
        const wrapper = chronologicalAssistant(assistant.component, context.component)
        own.add(wrapper)
        disposers.push(slots.register({
          name: SLOT, key: 'assistant-step', priority: -1, locale: 'chat',
          inject: assistant.inject, children: assistantChildren,
        }, wrapper))
        disposers.push(mirrorAssistantSlots(slots))
      }
      for (const key of ['turn-process', 'context']) {
        disposers.push(slots.register({ name: SLOT, key, priority: -1, locale: 'chat' }, component))
      }
    } catch (error) {
      clear()
      console.warn('[dsh-appearance] using the default context rows', error)
    }
  }
  const subscriptions = [SLOT, ...CHILDREN].map(key => slots.subscribe(key, sync))
  const unwatch = prefs.subscribe(sync)
  queueMicrotask(sync)
  return () => { stopped = true; subscriptions.forEach(stop => stop()); unwatch(); clear() }
}
