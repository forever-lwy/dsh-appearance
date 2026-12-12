import { jsx as _jsx } from "react/jsx-runtime";
import { assistantRenderSlot } from './assistant-slots.js';
import { stepTimeline } from './native-timeline.js';
/** Replay the stock Assistant and Context renderers in the recorded order.
 * The answer still has just one seat and one set of actions in Chat. */
export function chronologicalAssistant(assistant, context) {
    const Assistant = assistant;
    const Context = context;
    function Sequence(props) {
        const { node, groupPart, turnProcess } = props;
        const { turn, step, status } = node.data;
        const timeline = props.useChat((s) => stepTimeline(s, turn, step));
        if (!timeline || (turnProcess?.foldable && !turnProcess.open))
            return _jsx(Assistant, { ...props });
        const rows = groupPart === 'reasoning' ? timeline.reasoning
            : groupPart === 'response' ? timeline.response : [...timeline.reasoning, ...timeline.response];
        if (!rows.length)
            return _jsx("span", { hidden: true, "data-dsha-context-moved": "" });
        return _jsx("div", { className: "dsha-activity", children: rows.map(row => {
                if (row.kind === 'tool') {
                    return _jsx("div", { "data-dsha-native-tool": "", children: _jsx(Context, { ...props, node: row.node }) }, 'tool:' + row.node.key);
                }
                const streaming = status === 'running' && row.streaming;
                const interrupted = status === 'interrupted' && row.last;
                const part = {
                    ...node, data: {
                        ...node.data, blocks: row.blocks,
                        status: streaming ? 'running' : interrupted ? 'interrupted' : 'settled',
                    },
                };
                return _jsx(Assistant, { ...props, groupPart: undefined, node: part }, 'section:' + row.key);
            }) });
    }
    return function AssistantStep(props) {
        const renderSlot = assistantRenderSlot(props.renderSlot);
        return typeof props.useChat === 'function' && props.node.location.kind === 'step'
            ? _jsx(Sequence, { ...props, renderSlot: renderSlot })
            : _jsx(Assistant, { ...props, renderSlot: renderSlot });
    };
}
