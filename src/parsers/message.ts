import { isRealHumanPromptText } from '../core/index.js';

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function isToolOutput(value: Record<string, unknown>): boolean {
  return (
    value.functionResponse != null ||
    value.toolUseResult != null ||
    value.tool_use_id != null ||
    value.tool_call_id != null ||
    value.sourceToolAssistantUUID != null ||
    /^(?:tool_result|tool_result_output|tool_output|function_response|function_call_output|custom_tool_call_output)$/i.test(
      typeof value.type === 'string' ? value.type : '',
    )
  );
}

export function isSyntheticMessage(value: Record<string, unknown>): boolean {
  return (
    isToolOutput(value) ||
    [value.content, value.parts].some((content) => {
      const blocks = Array.isArray(content) ? content : [content];
      return blocks.some((item) => {
        const block = asRecord(item);
        return block && isToolOutput(block);
      });
    }) ||
    value.isMeta === true ||
    value.isCompactSummary === true ||
    value.isAutomated === true ||
    value.isSynthetic === true ||
    /^(?:system|developer|tool|function)$/i.test(typeof value.role === 'string' ? value.role : '')
  );
}

export function readHumanMessage(content: unknown): string {
  if (typeof content === 'string') return isRealHumanPromptText(content) ? content : '';
  const items = Array.isArray(content) ? content : [content];
  const blocks = items.map(asRecord);
  if (blocks.some((block) => block && isToolOutput(block))) return '';
  const text = items
    .map((item, index) => {
      if (typeof item === 'string') return item;
      const block = blocks[index];
      return (!block?.type || block.type === 'text' || block.type === 'input_text') &&
        typeof block?.text === 'string'
        ? block.text
        : '';
    })
    .filter(isRealHumanPromptText)
    .join('\n');
  return text;
}
