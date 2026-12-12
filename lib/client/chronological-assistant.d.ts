import { type ReactNode } from 'react';
import type { ChatNodeViewProps } from '@deepseek-ai/dsh-client-ui-chat/client';
type Props = ChatNodeViewProps<'assistant-step'> & {
    renderSlot: (key: string, owner: unknown, options?: unknown) => ReactNode;
};
/** Replay the stock Assistant and Context renderers in the recorded order.
 * The answer still has just one seat and one set of actions in Chat. */
export declare function chronologicalAssistant(assistant: unknown, context: unknown): (props: Props) => import("react").JSX.Element;
export {};
