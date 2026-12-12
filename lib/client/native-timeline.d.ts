import type { AssistantBlock, ChatNode, ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client';
interface Position {
    block: number;
    offset: number;
    order: number;
}
type Notice = ChatNode<'context'>;
type Part = {
    kind: 'tool';
    node: Notice;
} | {
    kind: 'message';
    key: string;
    blocks: AssistantBlock[];
    last?: boolean;
    streaming?: boolean;
};
export interface Timeline {
    readonly placed: ReadonlySet<string>;
    readonly reasoning: Part[];
    readonly response: Part[];
}
/** These offsets are emitted by Antigravity 0.9.3 in UTF-16 units, per step. */
export declare function nativePosition(node: Notice): Position | undefined;
/** Keep the leading process in Chat's reasoning seat. Once visible prose
 * begins, any further interleaving belongs in the response seat. Splits
 * are view-only. The original message and its actions retain all blocks. */
export declare function buildTimeline(blocks: readonly AssistantBlock[], notices: readonly Notice[]): Timeline | undefined;
export declare function stepTimeline(snapshot: ChatSnapshot, turn: number, step: number): Timeline | undefined;
export {};
