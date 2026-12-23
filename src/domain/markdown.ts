export type Span = { text: string; bold: boolean };
export type Block =
  | { type: 'heading' | 'paragraph'; spans: Span[] }
  | { type: 'item'; marker: string; depth: number; spans: Span[] }
  | { type: 'table'; rows: Span[][][] };

/** Reads the small part of Markdown the assistant uses. Links and images stay plain text. */
export function inlineSpans(input: string): Span[] {
  const spans: Span[] = [];
  let bold = false;
  let text = '';
  const flush = () => {
    if (text) spans.push({ text, bold });
    text = '';
  };
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === '\\' && /[\\`*_[\]<>|#~]/.test(input[i + 1] ?? '')) text += input[++i];
    else if (char === '*' && input[i + 1] === '*') {
      flush();
      bold = !bold;
      i++;
    } else if (char === '`') continue;
    // Drop emphasis marks, but keep a lone multiplication sign.
    else if (char === '*' && !(input[i - 1] === ' ' && input[i + 1] === ' ')) continue;
    else text += char;
  }
  flush();
  return spans;
}
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => inlineSpans(cell.trim()));

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length)
      blocks.push({ type: 'paragraph', spans: inlineSpans(paragraph.join(' ')) });
    paragraph = [];
  };
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const heading = /^\s*#{1,6}\s+(.+)$/.exec(line);
    const item = /^(\s*)(?:([-*•])|(\d{1,3}[.)]))\s+(.+)$/.exec(line);
    if (!line.trim() || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) flush();
    else if (heading) {
      flush();
      blocks.push({ type: 'heading', spans: inlineSpans(heading[1]) });
    } else if (/^\s*\|/.test(line) && /^\s*\|?[\s:|-]+$/.test(lines[i + 1] ?? '')) {
      flush();
      const rows = [cells(line)];
      for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(cells(lines[i]));
      i--;
      blocks.push({ type: 'table', rows });
    } else if (item) {
      flush();
      blocks.push({
        type: 'item',
        marker: item[3] ?? '•',
        depth: Math.min(3, Math.floor(item[1].length / 2)),
        spans: inlineSpans(item[4]),
      });
    } else paragraph.push(line.trim());
  }
  flush();
  return blocks;
}
