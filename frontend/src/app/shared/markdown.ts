import { Pipe, PipeTransform } from '@angular/core';

/**
 * A small, safe subset of Markdown for descriptions and comments:
 *
 *   **bold**  *italic*  `code`  [text](https://…)  bare https://… links
 *   lines starting "- " or "* " (a list), "1. " (a numbered list); blank lines between paragraphs
 *
 * Everything people typed is HTML-escaped first, so their text can never become markup or script;
 * only the tags made here are added, links only for http(s) and mailto. Angular's sanitizer checks
 * the result again when it's bound with [innerHTML].
 *
 * `mentions`: names to highlight after an @ (the people a comment mentions).
 */
export function renderMarkdown(text: string, mentions: readonly string[] = []): string {
  const blocks: string[] = [];
  /** The list being built, if any (an object, so the helpers below can change it). */
  const open: { list: { tag: 'ul' | 'ol'; items: string[] } | null } = { list: null };
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) blocks.push(`<p>${paragraph.join('<br>')}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    const list = open.list;
    if (list) {
      const style = list.tag === 'ul' ? 'list-disc' : 'list-decimal';
      const items = list.items.map((item) => `<li>${item}</li>`).join('');
      blocks.push(`<${list.tag} class="${style} space-y-0.5 ps-5">${items}</${list.tag}>`);
    }
    open.list = null;
  };

  // NUL marks the links set aside while formatting (see `format`). Typed ones would let text pose
  // as a link, or put markup inside another link's address, so they go.
  const clean = text.replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
  for (const line of clean.split('\n')) {
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const item = bullet ?? numbered;
    if (item) {
      flushParagraph();
      const tag = bullet ? 'ul' : 'ol';
      if (open.list?.tag !== tag) flushList();
      open.list ??= { tag, items: [] };
      open.list.items.push(inline(item[1], mentions));
    } else if (line.trim() === '') {
      flushParagraph();
      flushList();
    } else {
      flushList();
      paragraph.push(inline(line, mentions));
    }
  }
  flushParagraph();
  flushList();
  return blocks.join('');
}

/** One line: escaped, then code spans kept as they are and the rest formatted. */
function inline(line: string, mentions: readonly string[]): string {
  return line
    .split('`')
    .map((part, index) => {
      const safe = escapeHtml(part);
      // Odd parts sit between backticks: code, shown as typed.
      if (index % 2 === 1) {
        return `<code class="rounded bg-slate-100 px-1 font-mono text-[0.85em] dark:bg-slate-800">${safe}</code>`;
      }
      return format(safe, mentions);
    })
    .join('');
}

/**
 * One character of an address, in text that is already escaped: no space, no `)`, no \u0000 (the
 * marks of a link already set aside, which would nest it in this one), and not the start of an
 * escaped `<`, `>`, `"` or `'`, so an address never ends inside an entity (`&quot` in an href
 * would come back as a quote). `&amp;` stays: `?a=1&b=2` is a normal address.
 */
const URL_CHAR = String.raw`(?:(?!&(?:lt|gt|quot|#39);)[^\s\u0000])`;
/** [label](https://…) or [label](mailto:…): the address ends at the first `)`. */
const MARKDOWN_LINK = new RegExp(
  String.raw`\[([^\]\u0000]+)\]\(((?:https?:\/\/|mailto:)(?:(?!\))${URL_CHAR})+)\)`,
  'g',
);
/** A bare https://… address, without the punctuation or `)` that ends a sentence. */
const BARE_LINK = new RegExp(
  String.raw`(^|[\s(])(https?:\/\/${URL_CHAR}*(?:(?![.,;:!?)])${URL_CHAR}))`,
  'g',
);

/** Links, bold, italic and @mentions, on text that is already escaped. */
function format(safe: string, mentions: readonly string[]): string {
  const links: string[] = [];
  /** Links are set aside first, so bold or italic marks in a URL don't break it. */
  const keep = (html: string) => `\u0000${links.push(html) - 1}\u0000`;
  let result = safe
    .replace(MARKDOWN_LINK, (_, label: string, url: string) => keep(link(url, label)))
    .replace(BARE_LINK, (_, before: string, url: string) => before + keep(link(url, url)));
  result = result
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?=\S)(.+?)(?<=\S)\*(?![*\w])/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_(?=\S)(.+?)(?<=\S)_(?![_\w])/g, '$1<em>$2</em>');
  // Mentions before the links go back, so an "@Name" inside an address stays part of it.
  result = highlightMentions(result, mentions);
  return result.replace(/\u0000(\d+)\u0000/g, (_, index: string) => links[Number(index)]);
}

function link(url: string, label: string): string {
  return `<a href="${url}" rel="noopener noreferrer" class="font-medium text-brand-700 underline dark:text-sky-400">${label}</a>`;
}

/** Wraps "@Name" for each mentioned name (escaped like the text it's found in). */
function highlightMentions(html: string, mentions: readonly string[]): string {
  let result = html;
  for (const name of [...mentions].sort((a, b) => b.length - a.length)) {
    const safeName = escapeHtml(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    result = result.replace(
      new RegExp(`@${safeName}`, 'g'),
      `<span class="rounded bg-brand-50 px-0.5 font-medium text-brand-700 dark:bg-sky-500/15 dark:text-sky-300">@${escapeHtml(name)}</span>`,
    );
  }
  return result;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** `[innerHTML]="text | markdown: mentionNames"` (see renderMarkdown). */
@Pipe({ name: 'markdown' })
export class MarkdownPipe implements PipeTransform {
  transform(text: string | null | undefined, mentions: readonly string[] = []): string {
    return text ? renderMarkdown(text, mentions) : '';
  }
}
