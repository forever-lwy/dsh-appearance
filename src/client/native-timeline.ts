import type { AssistantBlock, ChatNode, ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'

interface Position { block: number; offset: number; order: number }
type Notice = ChatNode<'context'>
type Assistant = ChatNode<'assistant-step'>
type Part =
  | { kind: 'tool'; node: Notice }
  | { kind: 'message'; key: string; blocks: AssistantBlock[]; last?: boolean; streaming?: boolean }

export interface Timeline {
  readonly placed: ReadonlySet<string>
  readonly reasoning: Part[]
  readonly response: Part[]
}

/** These offsets are emitted by Antigravity 0.9.3 in UTF-16 units, per step. */
export function nativePosition(node: Notice): Position | undefined {
  const source = node.data.source as { kind?: string; position?: Position } | undefined
  const p = source?.kind === 'agy-native-tool' ? source.position : undefined
  if (!p || ![p.block, p.offset, p.order].every(x => Number.isSafeInteger(x) && x >= 0)) return
  return p
}

function fits(blocks: readonly AssistantBlock[], p: Position): boolean {
  if (p.block > blocks.length) return false
  if (p.offset === 0) return true
  const block = blocks[p.block]
  if (block?.kind !== 'reasoning' && block?.kind !== 'text') return false
  if (p.offset > block.text.length) return false
  // A partial update or stale notice must never bisect a surrogate pair.
  return !(/[\uD800-\uDBFF]/.test(block.text[p.offset - 1]) && /[\uDC00-\uDFFF]/.test(block.text[p.offset]))
}

/** Keep the leading process in Chat's reasoning seat. Once visible prose
 * begins, any further interleaving belongs in the response seat. Splits
 * are view-only. The original message and its actions retain all blocks. */
export function buildTimeline(blocks: readonly AssistantBlock[], notices: readonly Notice[]): Timeline | undefined {
  const marks = notices.flatMap(node => {
    const p = nativePosition(node)
    return p && fits(blocks, p) ? [{ ...p, node }] : []
  })
  if (!marks.length) return
  const thought = blocks.findIndex(b => b.kind === 'reasoning' && b.text.trim() !== '')
  const reply = blocks.findIndex(b => b.kind !== 'reasoning' && b.kind !== 'tool-call'
    && (b.kind !== 'text' || b.text.trim() !== ''))
  if (thought < 0 && reply < 0) return
  marks.sort((a, b) => a.block - b.block || a.offset - b.offset || a.order - b.order || a.node.data.seq - b.node.data.seq)
  const reasoning: Part[] = []
  const response: Part[] = []
  let rows = thought >= 0 && (reply < 0 || thought < reply) ? reasoning : response
  let pending: AssistantBlock[] = []
  let key = 'start'
  let last: Extract<Part, { kind: 'message' }> | undefined
  const flush = () => {
    if (pending.some(b => b.kind !== 'tool-call' && ((b.kind !== 'text' && b.kind !== 'reasoning') || b.text.trim()))) {
      last = { kind: 'message', key, blocks: pending }
      rows.push(last)
    }
    pending = []
  }
  let m = 0
  for (let index = 0; index <= blocks.length; index++) {
    const block = blocks[index]
    let offset = 0
    const append = (end?: number) => {
      if (!block || block.kind === 'tool-call') return
      if (block.kind !== 'reasoning' && block.kind !== 'text') {
        if (end === undefined) pending.push(block)
      } else {
        const text = block.text.slice(offset, end)
        if (text) pending.push({ ...block, text })
      }
    }
    if (index === reply && rows === reasoning) {
      flush()
      rows = response
      key = 'reply'
    }
    while (m < marks.length && marks[m].block === index) {
      const mark = marks[m++]
      append(mark.offset)
      offset = mark.offset
      flush()
      rows.push({ kind: 'tool', node: mark.node })
      key = mark.node.key
    }
    append()
  }
  flush()
  if (last) {
    last.last = true
    last.streaming = rows.at(-1) === last
  }
  return { reasoning, response, placed: new Set(marks.map(mark => mark.node.key)) }
}

// Chat replaces the step's key array when any member changes. Share a
// single projection between the two assistant seats and all moved notices.
const steps = new WeakMap<readonly string[], { assistant?: Assistant; timeline?: Timeline }>()

export function stepTimeline(snapshot: ChatSnapshot, turn: number, step: number): Timeline | undefined {
  const keys = snapshot.locations?.getStep?.(turn, step)
  if (!keys?.length) return
  const previous = steps.get(keys)
  if (previous?.assistant && snapshot.nodes.get(previous.assistant.key) === previous.assistant) return previous.timeline
  let assistant: Assistant | undefined
  const notices: Notice[] = []
  for (const key of keys) {
    const node = snapshot.nodes.get(key) as ChatNode | undefined
    if (!node || node.visibility === 'hidden') continue
    if (node.kind === 'assistant-step') assistant = node
    if (node.kind === 'context') notices.push(node)
  }
  const timeline = assistant && notices.length ? buildTimeline(assistant.data.blocks, notices) : undefined
  steps.set(keys, { assistant, timeline })
  return timeline
}
