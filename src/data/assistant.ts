import type { AssistantResult } from '../domain/assistant-types';

// Matches the website's lib/assistant-stream.ts: one JSON object per line.
export type AssistantProgress =
  { type: 'status'; text: string } | { type: 'text'; text: string } | { type: 'reset' };
type Line =
  AssistantProgress | { type: 'result'; result: unknown } | { type: 'error'; error: string };
export const STREAM_TYPE = 'application/x-ndjson';
const failed = 'The assistant could not complete this request. Try again. No entries were saved.';
type StreamResponse = Pick<Response, 'ok' | 'json'> & {
  headers: { get(name: string): string | null };
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }> } } | null;
};

export async function readAssistant(
  response: StreamResponse,
  onProgress: (event: AssistantProgress) => void,
): Promise<AssistantResult> {
  if (!response.headers.get('content-type')?.startsWith(STREAM_TYPE) || !response.body) {
    const value = (await response.json().catch(() => ({}))) as AssistantResult & { error?: string };
    if (!response.ok || typeof value.text !== 'string') throw Error(value.error || failed);
    return value;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  // Decode whole lines only, so a character split between chunks stays intact.
  let pending: Uint8Array[] = [];
  const take = (tail: Uint8Array) => {
    const parts = [...pending, tail];
    const bytes = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.length;
    }
    pending = [];
    return decoder.decode(bytes).trim();
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done || !value)
      throw Error(
        'The connection ended before the answer was finished. Try again. No entries were saved.',
      );
    let start = 0;
    for (let end = value.indexOf(10); end >= 0; end = value.indexOf(10, start)) {
      const line = take(value.subarray(start, end));
      start = end + 1;
      if (!line) continue;
      const event = JSON.parse(line) as Line;
      if (event.type === 'error') throw Error(event.error || failed);
      if (event.type === 'result') return event.result as AssistantResult;
      onProgress(event);
    }
    if (start < value.length) pending.push(value.slice(start));
  }
}
