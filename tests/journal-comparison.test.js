import assert from 'node:assert/strict';
import { test } from 'node:test';

globalThis.foundry = {
  applications: {
    api: {
      ApplicationV2: class {},
      HandlebarsApplicationMixin: (Base) => Base,
    },
  },
  utils: {
    escapeHTML: (text) =>
      text
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;'),
  },
};
globalThis.window = {};
const { SyncDialog } = await import('../scripts/dialogs/sync-dialog.js');
const { Utils } = await import('../scripts/modules/utils.js');

test('journal sync writes an Archivist table to an existing Foundry page as HTML', async (t) => {
  let page;
  const journal = {
    getFlag: () => ({}),
    pages: {
      contents: [
        {
          type: 'text',
          update: async (data) => {
            page = data;
          },
        },
      ],
    },
  };
  globalThis.game = { journal: new Map([['journal', journal]]) };
  t.after(() => delete globalThis.game);
  const markdown = [
    '# Inventory',
    '',
    '| Item | Qty |',
    '| --- | ---: |',
    '| **Lantern** | 2 |',
  ].join('\n');
  await SyncDialog.prototype._applyDiff({
    journalId: 'journal',
    changes: { description: { to: markdown } },
  });
  assert.deepEqual(page, {
    text: {
      content:
        '<h1>Inventory</h1><table><thead><tr><th>Item</th><th style="text-align:right">Qty</th></tr></thead>' +
        '<tbody><tr><td><strong>Lantern</strong></td><td style="text-align:right">2</td></tr></tbody></table>',
      format: 1,
    },
  });
});

test('journal table rendering keeps escaped pipes, empty cells and adjacent blocks', () => {
  const markdown = [
    'Intro',
    '| Name | Notes |',
    '| --- | --- |',
    '| A\\|B | `x\\|y` |',
    '| & <note> |',
    '## Next',
    'A | B',
    '--- | bad',
    '',
    '```',
    '| A | B |',
    '| --- | --- |',
    '```',
  ].join('\n');
  assert.equal(
    Utils.markdownToStoredHtml(markdown),
    '<p>Intro</p><table><thead><tr><th>Name</th><th>Notes</th></tr></thead>' +
      '<tbody><tr><td>A|B</td><td><code>x|y</code></td></tr>' +
      '<tr><td>&amp; &lt;note&gt;</td><td></td></tr></tbody></table>' +
      '<h2>Next</h2><p>A | B<br>--- | bad</p>' +
      '<pre><code>| A | B |\n| --- | --- |</code></pre>'
  );
});

test('journal sync ignores equivalent apostrophe encodings but detects edits and formatting', () => {
  const normalize = (html) =>
    SyncDialog.prototype._normalizeHtmlForComparison(html);
  const saved = "<h1>Journal</h1><p>The captain's ship</p>";
  assert.equal(
    normalize(saved),
    normalize('<h1>Journal</h1><p>The captain&#39;s ship</p>')
  );
  assert.equal(
    normalize(saved),
    normalize('<h1>Journal</h1><p>The captain&#x27;s ship</p>')
  );
  assert.notEqual(
    normalize(saved),
    normalize('<p>Journal</p><p>The captain&#39;s ship</p>')
  );
  assert.notEqual(
    normalize(saved),
    normalize('<h1>Journal</h1><p>The captain&#39;s sword</p>')
  );
});

test('journal sync ignores other equivalent character references', () => {
  const normalize = (html) =>
    SyncDialog.prototype._normalizeHtmlForComparison(html);
  const same = (a, b) => assert.equal(normalize(a), normalize(b));
  same("<p>it's</p>", '<p>it&apos;s</p>');
  same('<p>say "hi"</p>', '<p>say &quot;hi&quot;</p>');
  same('<p>say "hi"</p>', '<p>say &#34;hi&#x22;</p>');
  same('<p>it’s</p>', '<p>it&#8217;s</p>');
  // A curly apostrophe is a different character from ASCII '.
  assert.notEqual(normalize("<p>it's</p>"), normalize('<p>it&#8217;s</p>'));
  // Markup-significant references stay escaped, so text never becomes tags.
  assert.notEqual(normalize('<p>a<b</p>'), normalize('<p>a&lt;b</p>'));
  assert.notEqual(normalize('<p>&lt;b&gt;</p>'), normalize('<p><b></p>'));
  assert.notEqual(normalize('<p>&#60;b&#62;</p>'), normalize('<p><b></p>'));
  // Escaped entity text is still distinct from the character it names.
  assert.notEqual(normalize("<p>'</p>"), normalize('<p>&amp;#39;</p>'));
  // Named references are case-sensitive in HTML, so unknown variants remain
  // literal text rather than matching their decoded counterparts.
  assert.notEqual(normalize("<p>it's</p>"), normalize('<p>it&APOS;s</p>'));
  // The non-browser fallback never decodes markup, including attributes,
  // where doing so could move an attribute boundary.
  assert.notEqual(
    normalize('<p title="a&quot; style=&quot;color:red">x</p>'),
    normalize('<p title="a" style="color:red">x</p>')
  );
});

test('journal sync keeps non-collapsing Unicode spaces distinct', () => {
  const normalize = (html) =>
    SyncDialog.prototype._normalizeHtmlForComparison(html);
  assert.notEqual(normalize('<p>A&#8195;B</p>'), normalize('<p>A B</p>'));
  assert.notEqual(normalize('<p>A B</p>'), normalize('<p>A B</p>'));
  assert.equal(normalize('<p>A&#8195;B</p>'), normalize('<p>A B</p>'));
  // Collapsible HTML whitespace still folds.
  assert.equal(
    normalize('<p>A \t B</p>\n<p>C</p>'),
    normalize('<p>A B</p><p>C</p>')
  );
});

test('journal sync keeps whitespace written as a reference', () => {
  const normalize = (html) =>
    SyncDialog.prototype._normalizeHtmlForComparison(html);
  assert.notEqual(
    normalize('<strong>A</strong>&#32;<em>B</em>'),
    normalize('<strong>A</strong><em>B</em>')
  );
  assert.notEqual(
    normalize('<a href="https://example.com/a&#32;&#32;b">x</a>'),
    normalize('<a href="https://example.com/a&#32;b">x</a>')
  );
});

test('journal sync keeps leading stylesheet elements', () => {
  const normalize = (html) =>
    SyncDialog.prototype._normalizeHtmlForComparison(html);
  assert.notEqual(
    normalize('<style>p{color:red}</style><p>x</p>'),
    normalize('<p>x</p>')
  );
});

test('table rows split like markdown-it: a pipe after a backslash is literal', () => {
  assert.deepEqual(Utils._splitMarkdownTableRow('| C:\\\\| 5 |'), ['C:\\| 5']);
  assert.deepEqual(Utils._splitMarkdownTableRow('| A\\|B | 2 |'), ['A|B', '2']);
  assert.deepEqual(Utils._splitMarkdownTableRow('| a\\\\\\|b | 3 |'), [
    'a\\\\|b',
    '3',
  ]);
  assert.deepEqual(Utils._splitMarkdownTableRow('only A'), ['only A']);
  // Same output markdown-it 14.1.0 and GitHub produce for this row.
  assert.equal(
    Utils.markdownToStoredHtml(
      ['| A | B |', '| --- | --- |', '| C:\\\\| 5 |'].join('\n')
    ),
    '<table><thead><tr><th>A</th><th>B</th></tr></thead>' +
      '<tbody><tr><td>C:| 5</td><td></td></tr></tbody></table>'
  );
});

test('HTML table cells convert back to a Markdown table that renders the same cells', () => {
  const markdown = Utils._markdownTableFromCells(
    [
      ['Item', 'Qty'],
      ['Lantern', '2'],
      ['C:\\', 'a|b'],
      ['multi\n  line', ''],
    ],
    ['', 'right']
  );
  assert.equal(
    markdown,
    [
      '| Item | Qty |',
      '| --- | ---: |',
      '| Lantern | 2 |',
      '| C:\\ | a\\|b |',
      '| multi line |  |',
    ].join('\n')
  );
  assert.equal(
    Utils.markdownToStoredHtml(markdown),
    '<table><thead><tr><th>Item</th><th style="text-align:right">Qty</th></tr></thead><tbody>' +
      '<tr><td>Lantern</td><td style="text-align:right">2</td></tr>' +
      '<tr><td>C:\\</td><td style="text-align:right">a|b</td></tr>' +
      '<tr><td>multi line</td><td style="text-align:right"></td></tr></tbody></table>'
  );
});

test('a pipe-less body row stays in the table as a single padded cell', () => {
  const markdown = ['A | B', '--- | ---', 'only A', 'x | y', '', 'After'].join(
    '\n'
  );
  assert.equal(
    Utils.markdownToStoredHtml(markdown),
    '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody>' +
      '<tr><td>only A</td><td></td></tr><tr><td>x</td><td>y</td></tr>' +
      '</tbody></table><p>After</p>'
  );
});

test('HTML table conversion keeps the caption as a paragraph above the table', () => {
  const doc = { createTextNode: (text) => ({ text }) };
  const el = (tagName, children = [], attrs = {}) => {
    const node = {
      tagName,
      children,
      parent: null,
      get parentElement() {
        return this.parent;
      },
      style: {},
      getAttribute: (name) => attrs[name] ?? null,
      get textContent() {
        return attrs.text ?? children.map((c) => c.textContent).join('');
      },
      closest(tag) {
        let n = this;
        while (n && n.tagName.toLowerCase() !== tag) n = n.parent;
        return n;
      },
      querySelectorAll(tag) {
        const found = [];
        const walk = (n) =>
          n.children.forEach((c) => {
            if (c.tagName.toLowerCase() === tag) found.push(c);
            walk(c);
          });
        walk(this);
        return found;
      },
      replaceWith(replacement) {
        this.parent.children[this.parent.children.indexOf(this)] = replacement;
      },
    };
    children.forEach((c) => (c.parent = node));
    return node;
  };
  const text = (t) => el('#text', [], { text: t });
  const table = el('TABLE', [
    el('CAPTION', [text('  Party   loot ')]),
    el('TR', [
      el('TH', [text('Item')]),
      el('TH', [text('Qty')], { align: 'right' }),
    ]),
    el('TR', [el('TD', [text('Lantern')]), el('TD', [text('2')])]),
  ]);
  const root = el('DIV', [table]);
  root.ownerDocument = doc;
  Utils._replaceHtmlTablesWithMarkdown(root);
  const preTable = el('TABLE', [
    el('TR', [el('TD', [el('PRE', [text('if ready:\n    go()')])])]),
  ]);
  const preRoot = el('DIV', [preTable]);
  preRoot.ownerDocument = doc;
  Utils._replaceHtmlTablesWithMarkdown(preRoot);
  assert.equal(preRoot.children[0], preTable);

  const br = Utils._HTML_BREAK;
  // Edge breaks (Foundry wraps cell text in <p>) still convert to a table.
  const pTable = el('TABLE', [
    el('TR', [el('TH', [text(`\n  Item${br}${br}`)])]),
    el('TR', [el('TD', [text(`Lantern${br}${br}\n`)])]),
  ]);
  const pRoot = el('DIV', [pTable]);
  pRoot.ownerDocument = doc;
  Utils._replaceHtmlTablesWithMarkdown(pRoot);
  assert.equal(
    pRoot.children[0].text,
    '\n\n| Item |\n| --- |\n| Lantern |\n\n'
  );
  // An interior break (<br> or a second paragraph) keeps the table as text.
  const brTable = el('TABLE', [
    el('TR', [el('TH', [text('Item')])]),
    el('TR', [el('TD', [text(`first${br}second`)])]),
  ]);
  const brRoot = el('DIV', [brTable]);
  brRoot.ownerDocument = doc;
  Utils._replaceHtmlTablesWithMarkdown(brRoot);
  assert.equal(brRoot.children[0], brTable);

  // Merged cells (rowspan/colspan) keep the table as text so later cells
  // are not shifted into the wrong column.
  const spanTable = el('TABLE', [
    el('TR', [el('TH', [text('Item')]), el('TH', [text('Qty')])]),
    el('TR', [
      el('TD', [text('Lantern')], { rowspan: '2' }),
      el('TD', [text('2')]),
    ]),
    el('TR', [el('TD', [text('3')])]),
  ]);
  const spanRoot = el('DIV', [spanTable]);
  spanRoot.ownerDocument = doc;
  Utils._replaceHtmlTablesWithMarkdown(spanRoot);
  assert.equal(spanRoot.children[0], spanTable);

  // Nested tables stay as text: no generated pipes leak into the outer cell.
  const innerTable = el('TABLE', [
    el('TR', [el('TH', [text('Name')]), el('TH', [text('Qty')])]),
    el('TR', [el('TD', [text('Lantern')]), el('TD', [text('2')])]),
  ]);
  const outerTable = el('TABLE', [
    el('TR', [el('TH', [text('Loot')])]),
    el('TR', [el('TD', [innerTable])]),
  ]);
  const nestRoot = el('DIV', [outerTable]);
  nestRoot.ownerDocument = doc;
  Utils._replaceHtmlTablesWithMarkdown(nestRoot);
  assert.equal(nestRoot.children[0], outerTable);
  assert.equal(outerTable.children[1].children[0].children[0], innerTable);

  // rowspan="0" spans to the section end, so it also keeps the table as text.
  const zeroSpan = el('TABLE', [
    el('TR', [el('TH', [text('A')]), el('TH', [text('B')])]),
    el('TR', [el('TD', [text('L')], { rowspan: '0' }), el('TD', [text('2')])]),
  ]);
  const zeroRoot = el('DIV', [zeroSpan]);
  zeroRoot.ownerDocument = doc;
  Utils._replaceHtmlTablesWithMarkdown(zeroRoot);
  assert.equal(zeroRoot.children[0], zeroSpan);

  // A <tfoot> written before <tbody> still renders after the body rows.
  const footTable = el('TABLE', [
    el('THEAD', [el('TR', [el('TH', [text('Item')])])]),
    el('TFOOT', [el('TR', [el('TD', [text('Total')])])]),
    el('TBODY', [el('TR', [el('TD', [text('Lantern')])])]),
  ]);
  const footRoot = el('DIV', [footTable]);
  footRoot.ownerDocument = doc;
  Utils._replaceHtmlTablesWithMarkdown(footRoot);
  assert.equal(
    footRoot.children[0].text,
    '\n\n| Item |\n| --- |\n| Lantern |\n| Total |\n\n'
  );
  assert.equal(
    root.children[0].text,
    '\n\nParty loot\n\n| Item | Qty |\n| --- | ---: |\n| Lantern | 2 |\n\n'
  );
});

test('table cell conversion keeps non-breaking and em spaces', () => {
  const markdown = Utils._markdownTableFromCells([
    ['Name'],
    ['A\u00a0B'],
    ['\u2003x \n\t y '],
    ['\u00a0A\u00a0'],
  ]);
  assert.equal(
    markdown,
    '| Name |\n| --- |\n| A\u00a0B |\n| &#x2003;x y |\n| &#xa0;A&#xa0; |'
  );
  // Full round trip: edge spaces survive the renderer's cell trimming.
  assert.equal(
    Utils.markdownToStoredHtml(markdown),
    '<table><thead><tr><th>Name</th></tr></thead><tbody>' +
      '<tr><td>A\u00a0B</td></tr><tr><td>&#x2003;x y</td></tr>' +
      '<tr><td>&#xa0;A&#xa0;</td></tr></tbody></table>'
  );
});

test('a separator-only row renders as empty cells, not a literal pipe', () => {
  assert.deepEqual(Utils._splitMarkdownTableRow(' | '), []);
  assert.equal(
    Utils.markdownToStoredHtml(
      ['A | B', '--- | ---', ' | ', 'x | y'].join('\n')
    ),
    '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody>' +
      '<tr><td></td><td></td></tr><tr><td>x</td><td>y</td></tr></tbody></table>'
  );
});

test('fallback renderer matches markdown-it on bare one-column delimiters and block-like headers', () => {
  assert.equal(
    Utils.markdownToStoredHtml(['| Name |', '---', 'Lantern'].join('\n')),
    '<table><thead><tr><th>Name</th></tr></thead>' +
      '<tbody><tr><td>Lantern</td></tr></tbody></table>'
  );
  assert.equal(
    Utils.markdownToStoredHtml(
      ['# | Item | Qty', '--- | --- | ---', '1 | a | 2'].join('\n')
    ),
    '<table><thead><tr><th>#</th><th>Item</th><th>Qty</th></tr></thead>' +
      '<tbody><tr><td>1</td><td>a</td><td>2</td></tr></tbody></table>'
  );
  assert.equal(
    Utils.markdownToStoredHtml(['Title', '---'].join('\n')).includes('<table>'),
    false
  );
});

test('table cells keep backslashes in literal backticks and before pipes', () => {
  const markdown = Utils._markdownTableFromCells([
    ['Path'],
    ['`C:\\Temp`'],
    ['x\\|y'],
  ]);
  assert.equal(markdown, '| Path |\n| --- |\n| `C:\\Temp` |\n| x\\\\\\|y |');
  assert.equal(
    Utils.markdownToStoredHtml(markdown),
    '<table><thead><tr><th>Path</th></tr></thead><tbody>' +
      '<tr><td><code>C:\\Temp</code></td></tr><tr><td>x\\|y</td></tr></tbody></table>'
  );
});

test('a header made of one cell with an escaped pipe still forms a table', () => {
  const table =
    '<table><thead><tr><th>Name|Alias</th></tr></thead>' +
    '<tbody><tr><td>Lantern</td></tr></tbody></table>';
  assert.equal(
    Utils.markdownToStoredHtml('Name\\|Alias\n| --- |\nLantern'),
    table
  );
  assert.equal(Utils.markdownToStoredHtml('Name\\|Alias\n---\nLantern'), table);
  assert.equal(
    Utils.markdownToStoredHtml('Just A\\|B prose'),
    '<p>Just A|B prose</p>'
  );
});

test('indented code is never promoted to a table, as in markdown-it', () => {
  for (const pad of ['    ', '\t']) {
    const html = Utils.markdownToStoredHtml(
      [`${pad}| A | B |`, `${pad}| --- | --- |`, `${pad}| 1 | 2 |`].join('\n')
    );
    assert.equal(html.includes('<table>'), false);
  }
  assert.equal(
    Utils.markdownToStoredHtml(
      ['   | A |', '   | --- |', '   | 1 |'].join('\n')
    ),
    '<table><thead><tr><th>A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>'
  );
  const ended = Utils.markdownToStoredHtml(
    ['| A |', '| --- |', '    | 1 |'].join('\n')
  );
  assert.ok(
    ended.startsWith('<table><thead><tr><th>A</th></tr></thead></table>')
  );
});

test('fallback table padding is capped like markdown-it', () => {
  const header = '|' + ' h |'.repeat(500);
  const delimiter = '|' + ' --- |'.repeat(500);
  const body = Array.from({ length: 200 }, () => 'x').join('\n');
  const html = Utils.markdownToStoredHtml([header, delimiter, body].join('\n'));
  // 499 padded cells per row: the table stops after 131 rows (> 0x10000).
  assert.equal(html.match(/<tr>/g).length, 1 + 131);
  assert.ok(html.endsWith('</p>'));
});

test('a backslash before a trailing non-breaking space stays literal', () => {
  const markdown = Utils._markdownTableFromCells([['Name'], ['a\\ ']]);
  assert.equal(markdown, '| Name |\n| --- |\n| a\\\\&#xa0; |');
  assert.equal(
    Utils.markdownToStoredHtml(markdown),
    '<table><thead><tr><th>Name</th></tr></thead>' +
      '<tbody><tr><td>a\\&#xa0;</td></tr></tbody></table>'
  );
});

test('a lone pipe header is zero columns, so it never forms a table', () => {
  assert.equal(
    Utils.markdownToStoredHtml(['|', '---', 'x'].join('\n')).includes(
      '<table>'
    ),
    false
  );
});

test('an over-wide body row cannot reset the padding cap', () => {
  const header = '|' + ' h |'.repeat(500);
  const delimiter = '|' + ' --- |'.repeat(500);
  const wide = '|' + ' w |'.repeat(5000);
  const body = Array.from({ length: 200 }, () => 'x').join('\n');
  const html = Utils.markdownToStoredHtml(
    [header, delimiter, wide, body].join('\n')
  );
  // The wide row adds no credit: still 131 padded rows after it.
  assert.equal(html.match(/<tr>/g).length, 1 + 1 + 131);
});

test('journal save payloads keep table Markdown through the API normalizer', async (t) => {
  const { ArchivistApiService } = await import(
    '../scripts/services/archivist-api.js'
  );
  const api = new ArchivistApiService();
  // Cells as the first HTML-to-Markdown pass extracts them from Foundry HTML.
  const markdown = Utils._markdownTableFromCells([
    ['Name', 'Notes'],
    [' Indented', 'A|B'],
    ['x<y', 'y>z'],
  ]);
  const reparse = t.mock.method(Utils, 'toMarkdownIfHtml', () => {
    throw new Error('Markdown was parsed as HTML a second time');
  });
  const payload = api._normalizePayload({ id: 'j1', content: markdown });
  assert.equal(reparse.mock.callCount(), 0);
  assert.equal(payload.content, markdown);
  assert.equal(
    Utils.markdownToStoredHtml(payload.content),
    '<table><thead><tr><th>Name</th><th>Notes</th></tr></thead><tbody>' +
      '<tr><td>&#xa0;Indented</td><td>A|B</td></tr>' +
      '<tr><td>x&lt;y</td><td>y&gt;z</td></tr></tbody></table>'
  );
  reparse.mock.restore();

  // Raw Foundry HTML from callers that do not convert is still converted.
  const convert = t.mock.method(Utils, 'toMarkdownIfHtml', () => 'converted');
  assert.equal(
    api._normalizePayload({ content: '<p>Lantern</p>' }).content,
    'converted'
  );
  assert.equal(
    api._normalizePayload({ description: 'Note<br>two' }).description,
    'converted'
  );
  assert.equal(convert.mock.callCount(), 2);
});

test('HTML detection treats a pipe table after an inline tag as Markdown', () => {
  const md = ['<strong>Loot</strong>', '', '| A |', '| --- |', '| 1 |'].join(
    '\n'
  );
  assert.equal(Utils.looksLikeStoredHtml(md), false);
  assert.equal(Utils.isHtmlToConvert(md), false);
  assert.equal(Utils.isHtmlToConvert(['Loot <b>x</b>', md].join('\n')), false);
  assert.equal(
    Utils.isHtmlToConvert('<table><tr><td>a</td></tr></table>'),
    true
  );
  assert.equal(Utils.isHtmlToConvert('plain & simple'), false);
});

test('break marking consumes opening tags whose quoted attributes contain >', () => {
  const br = Utils._HTML_BREAK;
  assert.equal(
    Utils._markHtmlBreaks('<p title="a > b">Text</p>'),
    `${br}Text${br}${br}`
  );
  assert.equal(
    Utils._markHtmlBreaks(`<li data-x='1 > 0'>One<br class="a>b">Two`),
    `${br}• One${br}Two`
  );
  // Inline tags are left for the DOM parser.
  assert.equal(
    Utils._markHtmlBreaks('<span title="x > y">a</span>'),
    '<span title="x > y">a</span>'
  );
});

test('list item text stays on its bullet when wrapped in a paragraph', () => {
  const br = Utils._HTML_BREAK;
  assert.equal(
    Utils._markHtmlBreaks(
      '<ul><li><p>One</p></li><li>\n  <p>Two</p></li></ul>'
    ),
    `<ul>${br}• One${br}${br}</li>${br}• Two${br}${br}</li></ul>`
  );
  // A nested item still starts on its own line.
  assert.equal(
    Utils._markHtmlBreaks('<li><ul><li>x</li></ul></li>'),
    `${br}• <ul>${br}• x</li></ul></li>`
  );
});

test('a ragged HTML table past the padding budget stays as text', () => {
  const doc = { createTextNode: (text) => ({ text }) };
  const cell = (tag) => ({
    tagName: tag,
    children: [],
    style: {},
    textContent: 'v',
    getAttribute: () => null,
  });
  const rows = [
    { cells: Array.from({ length: 500 }, () => cell('TH')) },
    ...Array.from({ length: 140 }, () => ({ cells: [cell('TD')] })),
  ];
  const table = {
    tagName: 'TABLE',
    children: [],
    querySelectorAll: (sel) =>
      sel === 'tr'
        ? rows.map((r) => ({
            children: r.cells,
            closest: (tag) => (tag === 'table' ? table : null),
          }))
        : [],
    replaceWith() {
      throw new Error('ragged table should not be replaced');
    },
  };
  const root = { ownerDocument: doc, querySelectorAll: () => [table] };
  // 140 rows x 499 padded cells = 69,860 > 0x10000.
  Utils._replaceHtmlTablesWithMarkdown(root);
});

test('table captions keep explicit line breaks', () => {
  const br = Utils._HTML_BREAK;
  const doc = { createTextNode: (text) => ({ text }) };
  const node = (tagName, children = [], text) => ({
    tagName,
    children,
    style: {},
    getAttribute: () => null,
    textContent: text ?? children.map((c) => c.textContent).join(''),
  });
  const th = node('TH', [], 'Room');
  const td = node('TD', [], 'Hall');
  const caption = node('CAPTION', [], `${br}  North${br}Wing ${br}${br}`);
  const trs = [node('TR', [th]), node('TR', [td])];
  let replaced;
  const table = {
    tagName: 'TABLE',
    children: [caption, ...trs],
    querySelectorAll: (sel) =>
      sel === 'tr'
        ? trs.map((tr) => ({
            ...tr,
            closest: (tag) => (tag === 'table' ? table : null),
          }))
        : [],
    replaceWith: (n) => (replaced = n),
  };
  Utils._replaceHtmlTablesWithMarkdown({
    ownerDocument: doc,
    querySelectorAll: () => [table],
  });
  assert.equal(
    replaced.text,
    `\n\nNorth${br}Wing\n\n| Room |\n| --- |\n| Hall |\n\n`
  );
});

test('Markdown-format pages are sent as-is, not reparsed as HTML', (t) => {
  const markdown = Utils._markdownTableFromCells([
    ['Name', 'Notes'],
    [' Indented', 'x<y'],
    ['A|B', 'y>z'],
  ]);
  const page = { type: 'text', text: { format: 2, markdown } };
  const reparse = t.mock.method(Utils, 'toMarkdownIfHtml', () => {
    throw new Error('Markdown page was parsed as HTML');
  });
  assert.equal(Utils.toMarkdownForPage(page), markdown);
  assert.equal(reparse.mock.callCount(), 0);
  reparse.mock.restore();
  // HTML pages still go through the converter.
  const convert = t.mock.method(Utils, 'toMarkdownIfHtml', () => 'converted');
  const htmlPage = { type: 'text', text: { format: 1, content: '<p>x</p>' } };
  assert.equal(Utils.toMarkdownForPage(htmlPage), 'converted');
  assert.equal(convert.mock.callCount(), 1);
});

test('pipes inside code spans keep their backslash run as written', () => {
  const markdown = Utils._markdownTableFromCells([
    ['Code', 'Text'],
    ['`x\\|y`', 'a\\|b'],
    ['`p|q`', '`open|half'],
  ]);
  assert.equal(
    markdown,
    [
      '| Code | Text |',
      '| --- | --- |',
      '| `x\\\\|y` | a\\\\\\|b |',
      '| `p\\|q` | `open\\|half |',
    ].join('\n')
  );
  assert.equal(
    Utils.markdownToStoredHtml(markdown),
    '<table><thead><tr><th>Code</th><th>Text</th></tr></thead><tbody>' +
      '<tr><td><code>x\\|y</code></td><td>a\\|b</td></tr>' +
      '<tr><td><code>p|q</code></td><td>`open|half</td></tr></tbody></table>'
  );
});

test('HTML tag matching stops at real tag boundaries, not hyphenated names', () => {
  const br = Utils._HTML_BREAK;
  assert.equal(
    Utils._markHtmlBreaks('<p-card>a</p-card><br-tag>b<li-item>c'),
    '<p-card>a</p-card><br-tag>b<li-item>c'
  );
  assert.equal(Utils._markHtmlBreaks('a<br/>b<p>c'), `a${br}b${br}c`);
  assert.equal(Utils.isHtmlToConvert('<p-card>Loot</p-card>'), false);
  assert.equal(Utils.looksLikeStoredHtml('<p-card>Loot</p-card>'), false);
  assert.equal(Utils.isHtmlToConvert('<p>Loot</p>'), true);
});

test('a bare one-column alignment delimiter after inline HTML is Markdown', () => {
  const md = '<strong>Loot</strong>\n\n| Item |\n:--\n| Lantern |';
  assert.equal(Utils.looksLikeStoredHtml(md), false);
  assert.equal(Utils.isHtmlToConvert(md), false);
  assert.equal(
    Utils.markdownToStoredHtml(md).includes(
      '<th style="text-align:left">Item</th>'
    ),
    true
  );
  // Without a header row holding a pipe, `:--` is just text.
  assert.equal(Utils._hasMarkdownTableDelimiter('Item\n:--'), false);
});

test('a delimiter row inside an HTML element does not hide raw HTML', () => {
  assert.equal(
    Utils.isHtmlToConvert('<b>Notes</b><pre>\n| --- |\n</pre>'),
    true
  );
  assert.equal(
    Utils.isHtmlToConvert(
      '<details><table><tr><td>\n| --- |\n</td></tr></table></details>'
    ),
    true
  );
  for (const html of [
    '<script>alert(1)</script>',
    'Map <iframe src="x"></iframe>',
    '<svg onload="x"></svg>\n| A |\n| --- |',
  ]) {
    assert.equal(Utils.isHtmlToConvert(html), true, html);
  }
});

test('payloads marked as Markdown are not parsed as HTML again', async (t) => {
  const { ArchivistApiService } = await import(
    '../scripts/services/archivist-api.js'
  );
  const api = new ArchivistApiService();
  const reparse = t.mock.method(Utils, 'toMarkdownIfHtml', () => {
    throw new Error('Markdown was parsed as HTML a second time');
  });
  // A literal `<p>` typed before a table, and Markdown with an inline span:
  // both fool the HTML heuristic, so the caller marks them instead.
  const content = 'Use <p> tags\n\n| A |\n| --- |\n| &#xa0;x |';
  const description = 'Hello <span>there</span> &amp; `<p>`';
  const payload = api._normalizePayload(
    Utils.markMarkdownPayload({ id: 'j1', content, description })
  );
  assert.equal(reparse.mock.callCount(), 0);
  assert.deepEqual(payload, { id: 'j1', content, description });
  assert.equal(JSON.stringify(payload).includes('markdownPayload'), false);
  reparse.mock.restore();

  // Active content is still stripped from a marked payload.
  const strip = t.mock.method(Utils, 'toMarkdownIfHtml', () => 'stripped');
  assert.equal(
    api._normalizePayload(
      Utils.markMarkdownPayload({ content: 'x <script>y</script>' })
    ).content,
    'stripped'
  );
  assert.equal(strip.mock.callCount(), 1);
});

test('a converted table with a literal <p> cell survives a marked save', async (t) => {
  const { ArchivistApiService } = await import(
    '../scripts/services/archivist-api.js'
  );
  const api = new ArchivistApiService();
  // What the sheet's save converts `<th>&lt;p&gt;</th>` to.
  const content = '| Element | <p> |\n| --- | --- |\n| para | block |';
  // Unmarked, the literal tag hides the table from the heuristic.
  assert.equal(Utils.isHtmlToConvert(content), true);
  const reparse = t.mock.method(Utils, 'toMarkdownIfHtml', () => {
    throw new Error('Markdown was parsed as HTML a second time');
  });
  const payload = api._normalizePayload(
    Utils.markMarkdownPayload({ id: 'j1', title: 'Tags', content })
  );
  assert.equal(reparse.mock.callCount(), 0);
  assert.equal(payload.content, content);
});

test('API payload builders mark their converted descriptions', () => {
  const journal = {
    name: 'Guild',
    img: '',
    pages: { contents: [{ type: 'text', text: { content: '' } }] },
  };
  for (const payload of [
    Utils.toApiFactionPayload(journal, 'w'),
    Utils.toApiLocationPayload(journal, 'w'),
  ]) {
    assert.equal(payload[Utils.MARKDOWN_PAYLOAD], true);
    assert.deepEqual(Object.keys(payload), [
      'name',
      'description',
      'campaign_id',
    ]);
  }
});

test('break marking never starts a tag inside another tag attribute', () => {
  const html = '<a title="Use <p tags">First</a><a title="a > b">Second</a>';
  assert.equal(Utils._markHtmlBreaks(html), html);
  const br = Utils._HTML_BREAK;
  assert.equal(
    Utils._markHtmlBreaks('<!-- <p> --><img alt="<br>">x<p>y'),
    `<!-- <p> --><img alt="<br>">x${br}y`
  );
});

test('code span lookup stays linear for many spans and pipes', () => {
  const cell = '`a`|'.repeat(40000);
  const started = performance.now();
  const markdown = Utils._markdownTableFromCells([['H'], [cell]]);
  assert.ok(performance.now() - started < 1000);
  assert.equal(markdown.split('\n')[2], `| ${'`a`\\|'.repeat(40000)} |`);
  assert.deepEqual(Utils._markdownCodeSpans('\\``a` ``b`` `c'), [
    { openIdx: 2, openEnd: 3, closeIdx: 4, closeEnd: 5 },
    { openIdx: 6, openEnd: 8, closeIdx: 9, closeEnd: 11 },
  ]);
});

test('long backslash and space runs serialize in linear time', () => {
  const run = '\\'.repeat(32000);
  for (const [cellText, expected] of [
    [`a${run}z`, `a${run}z`],
    [`a${' '.repeat(32000)}z`, `a${' '.repeat(32000)}z`],
    [`${run} `, `${run}${run}&#xa0;`],
    [`x${run}|y`, `x${run}${run}\\|y`],
  ]) {
    const started = performance.now();
    const markdown = Utils._markdownTableFromCells([['H'], [cellText]]);
    assert.ok(performance.now() - started < 200);
    assert.equal(markdown.split('\n')[2], `| ${expected} |`);
  }
});

test('unterminated tags and long caption breaks convert in linear time', () => {
  for (const html of [
    '<' + 'a'.repeat(64000),
    '<a '.repeat(20000),
    '<a "'.repeat(16000),
    '<!--'.repeat(16000),
    '<a>'.repeat(10000) + '</b>'.repeat(10000),
    '<table><caption>' +
      '<br>'.repeat(32000) +
      'Cap</caption><tr><td>a</td></tr></table>',
  ]) {
    const started = performance.now();
    Utils._markHtmlBreaks(html);
    Utils._textOutsideHtmlElements(html);
    Utils.isHtmlToConvert(html);
    assert.ok(performance.now() - started < 500, html.slice(0, 20));
  }
});

test('the tag scanner reads tags like the regex it replaces', () => {
  const html =
    '<a title="x>y" href=\'<p>\'>t</a><!-- <p> --><br/>\n<p:x a=<b>><a-> <!-- open';
  const tokens = Utils._scanHtmlTags(html).map((t) =>
    t.comment ? '!' : `${t.slash ? '/' : ''}${t.name}|${t.rest}`
  );
  assert.deepEqual(tokens, [
    `a| title="x>y" href='<p>'`,
    '/a|',
    '!',
    'br|/',
    'p|:x a=<b',
    'a-|',
  ]);
  // With `\b` placement, trailing hyphens are attribute text.
  assert.equal(
    Utils._scanHtmlTags('<a->', { wordBoundary: true })[0].name,
    'a'
  );
});

test('table cell edges are trimmed without rescanning inner whitespace', () => {
  const br = Utils._HTML_BREAK;
  const doc = { createTextNode: (text) => ({ text }) };
  const cell = (text) => ({
    tagName: 'TD',
    children: [],
    style: {},
    textContent: text,
    getAttribute: () => null,
  });
  let replaced;
  const rows = [[cell(`${br} H \n`)], [cell(`a${' '.repeat(64000)}z${br}\t`)]];
  const table = {
    tagName: 'TABLE',
    children: [],
    querySelectorAll: (sel) =>
      sel === 'tr'
        ? rows.map((cells) => ({
            children: cells,
            closest: (tag) => (tag === 'table' ? table : null),
          }))
        : [],
    replaceWith: (node) => (replaced = node.text),
  };
  const started = performance.now();
  Utils._replaceHtmlTablesWithMarkdown({
    ownerDocument: doc,
    querySelectorAll: () => [table],
  });
  assert.ok(performance.now() - started < 500);
  assert.equal(replaced, '\n\n| H |\n| --- |\n| a z |\n\n');
});

test('source characters that match the internal markers are kept', (t) => {
  // The marker step is pure string work; check escape and restore directly,
  // and that a marked break is still told apart from a literal marker.
  const br = Utils._HTML_BREAK;
  for (const source of [
    'AB',
    'AB',
    'AaB',
    'x &#xE002; &#XE003 &#57348; &#xe0021; &#573460;',
  ]) {
    const escaped = Utils._escapeHtmlMarkers(source);
    assert.equal(/[]/.test(escaped), false, source);
    assert.equal(/&#(?:x0*e00[2-4]\b|0*5734[6-8]\b)/i.test(escaped), false);
    const marked = Utils._markHtmlBreaks(escaped + '<br>');
    assert.equal(marked.endsWith(br), true);
  }
  assert.equal(
    Utils._restoreHtmlMarkers(Utils._escapeHtmlMarkers('ABa')),
    'ABa'
  );
  assert.equal(
    Utils._escapeHtmlMarkers('&#xE002; &#57347 &#xe0021;'),
    'a b &#xe0021;'
  );
  // End to end through a minimal DOM whose parser keeps text as written.
  globalThis.document = {
    createElement: () => {
      const el = {
        querySelectorAll: () => [],
        set innerHTML(html) {
          el.textContent = html.replace(/<[^>]*>/g, '');
        },
      };
      return el;
    },
  };
  t.after(() => delete globalThis.document);
  assert.equal(Utils.toMarkdownIfHtml('<p>AB</p>'), 'AB');
  assert.equal(Utils.toMarkdownIfHtml('<p>AB</p>'), 'AB');
  assert.equal(Utils.toMarkdownIfHtml('A<br>B'), 'A\nB');
});
