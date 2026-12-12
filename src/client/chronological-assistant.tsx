import { type ComponentType, type ReactNode } from 'react'
import type { ChatNodeViewProps, ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import { assistantRenderSlot } from './assistant-slots.js'
import { stepTimeline, type Timeline } from './native-timeline.js'

type Props = ChatNodeViewProps<'assistant-step'> & {
  renderSlot: (key: string, owner: unknown, options?: unknown) => ReactNode
}
type ContextProps = ChatNodeViewProps<'context'>

/** Replay the stock Assistant and Context renderers in the recorded order.
 * The answer still has just one seat and one set of actions in Chat. */
export function chronologicalAssistant(assistant: unknown, context: unknown) {
  const Assistant = assistant as ComponentType<Props>
  const Context = context as ComponentType<ContextProps>

  function Sequence(props: Props) {
    const { node, groupPart, turnProcess } = props
    const { turn, step, status } = node.data
    const timeline: Timeline | undefined = props.useChat((s: ChatSnapshot) => stepTimeline(s, turn, step))
    if (!timeline || (turnProcess?.foldable && !turnProcess.open)) return <Assistant {...props}/>

    const rows = groupPart === 'reasoning' ? timeline.reasoning
      : groupPart === 'response' ? timeline.response : [...timeline.reasoning, ...timeline.response]
    if (!rows.length) return <span hidden data-dsha-context-moved=""/>
    return <div className="dsha-activity">
      {rows.map(row => {
        if (row.kind === 'tool') {
          return <div key={'tool:' + row.node.key} data-dsha-native-tool="">
            <Context {...props} node={row.node}/>
          </div>
        }
        const streaming = status === 'running' && row.streaming
        const interrupted = status === 'interrupted' && row.last
        const part = {
          ...node, data: {
            ...node.data, blocks: row.blocks,
            status: streaming ? 'running' as const : interrupted ? 'interrupted' as const : 'settled' as const,
          },
        }
        return <Assistant key={'section:' + row.key} {...props} groupPart={undefined} node={part}/>
      })}
    </div>
  }

  return function AssistantStep(props: Props) {
    const renderSlot = assistantRenderSlot(props.renderSlot)
    return typeof props.useChat === 'function' && props.node.location.kind === 'step'
      ? <Sequence {...props} renderSlot={renderSlot}/>
      : <Assistant {...props} renderSlot={renderSlot}/>
  }
}
