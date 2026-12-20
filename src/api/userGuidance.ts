import type { Message } from './types';

/** Compatibility for transcripts recorded before user-origin metadata was introduced. */
const RUNTIME_NOTE = /^(?:compaction_|background_|auto_continue_|required_tool_|ran_out_thinking_|thought_without_answering_|deferred_|report_|completion_|validation_)/;

/** Human instructions stay current across tool rounds; app nudges and peer reports do not. */
export function isHumanInstruction(message: Message): boolean {
  return message.role === 'user' && !!message.content.trim() &&
    (message.userOrigin === 'human' || (message.userOrigin !== 'runtime' && !RUNTIME_NOTE.test(message.id)));
}
