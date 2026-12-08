import { renderMarkdown } from './markdown';

/** The only markup renderMarkdown may produce. */
const TAGS = new Set(['P', 'BR', 'STRONG', 'EM', 'CODE', 'A', 'UL', 'OL', 'LI', 'SPAN']);
const ATTRIBUTES = new Set(['class', 'href', 'rel']);

/**
 * Checks the rendered HTML the way a browser parses it: only our tags and attributes, links only
 * to http(s) or mailto with nothing that broke out of the address, and no link inside a link.
 * Returns the links' addresses.
 */
function parseSafely(html: string): string[] {
  const template = document.createElement('template');
  template.innerHTML = html;
  const hrefs: string[] = [];
  for (const element of template.content.querySelectorAll('*')) {
    expect(TAGS.has(element.tagName), `unexpected <${element.tagName}> in ${html}`).toBe(true);
    for (const attribute of element.getAttributeNames()) {
      expect(ATTRIBUTES.has(attribute), `unexpected ${attribute}= in ${html}`).toBe(true);
    }
    if (element.tagName === 'A') {
      const href = element.getAttribute('href') ?? '';
      expect(href, html).toMatch(/^(https?:\/\/|mailto:)/);
      expect(href, html).not.toMatch(/[<>"\s]/);
      expect(element.getAttribute('rel')).toBe('noopener noreferrer');
      expect(element.querySelector('a'), `a link inside a link in ${html}`).toBeNull();
      hrefs.push(href);
    }
  }
  return hrefs;
}

describe('renderMarkdown against injection', () => {
  it('keeps typed HTML as text', () => {
    for (const attack of [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      '"><svg onload=alert(1)>',
      "'-alert(1)-'",
      '`<script>alert(1)</script>`',
      '**<iframe src=javascript:alert(1)>**',
      '- <b onmouseover=alert(1)>item</b>',
    ]) {
      const html = renderMarkdown(attack);
      parseSafely(html);
      expect(html).not.toMatch(/<(script|img|svg|iframe|b)\b/i);
    }
  });

  it('makes links only for http(s) and mailto, and nothing can break out of the address', () => {
    expect(parseSafely(renderMarkdown('[x](javascript:alert(1))'))).toEqual([]);
    expect(parseSafely(renderMarkdown('[x](data:text/html,<script>alert(1)</script>)'))).toEqual(
      [],
    );
    expect(parseSafely(renderMarkdown('[x](vbscript:msgbox)'))).toEqual([]);
    const quoted = parseSafely(renderMarkdown('[x](https://a.example/" onmouseover="alert(1))'));
    expect(quoted.every((href) => !href.includes('"'))).toBe(true);
    expect(parseSafely(renderMarkdown('[mail](mailto:a@b.example)'))).toEqual([
      'mailto:a@b.example',
    ]);
  });

  it('ignores typed NUL characters, which mark links while formatting', () => {
    const attack = 'https://a.example/\u00001\u0000 and [b](https://b.example)';
    const hrefs = parseSafely(renderMarkdown(attack));
    expect(hrefs).toEqual(['https://a.example/1', 'https://b.example']);
  });

  it('doesn’t nest a [label](url) link in a bare address right before it', () => {
    const hrefs = parseSafely(renderMarkdown('https://a.example/[b](https://b.example)'));
    expect(hrefs).toHaveLength(2);
  });

  it('leaves an @mention inside an address alone', () => {
    const html = renderMarkdown('see https://a.example/@Admin and @Admin', ['Admin']);
    expect(parseSafely(html)).toEqual(['https://a.example/@Admin']);
    expect(html.match(/<span/g)).toHaveLength(1); // only the mention outside the link
  });

  it('escapes the names it highlights', () => {
    const name = '<img src=x onerror=alert(1)>';
    const html = renderMarkdown(`hi @${name}`, [name]);
    parseSafely(html);
    expect(html).toContain('@&lt;img');
  });

  it('stays safe on random mixes of the tricky pieces', () => {
    const pieces = [
      'https://a.example/',
      '[l](https://b.example)',
      '[l](javascript:x)',
      '@Admin',
      '\u0000',
      '0',
      '**',
      '*',
      '_',
      '`',
      '<',
      '>',
      '"',
      "'",
      '&',
      ' ',
      '(',
      ')',
      '[',
      ']',
      '\n',
      '- ',
      'mailto:x@y.example',
    ];
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let run = 0; run < 500; run++) {
      let text = '';
      const length = 1 + Math.floor(random() * 14);
      for (let index = 0; index < length; index++) {
        text += pieces[Math.floor(random() * pieces.length)];
      }
      parseSafely(renderMarkdown(text, ['Admin']));
    }
  });
});
