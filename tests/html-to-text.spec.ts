import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { htmlToText } from '../src/htmlToText';

/** HTML with the text html-to-text 10.0.1 made of it: chosen cases, then random ones. */
const RECORDED: [string, string][] = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'html.json'), 'utf8'));

describe('the text of an HTML mail', () => {
    test('is what html-to-text made of it', () => {
        for (const [html, text] of RECORDED) expect(htmlToText(html), html).toBe(text);
    });

    test.each([
        ['paragraphs and line breaks', '<p>Hi Ann,</p><p>one<br>two</p>', 'Hi Ann,\n\none\ntwo'],
        ['headings in capitals', '<h1>Welcome</h1><p>text</p>', 'WELCOME\n\ntext'],
        ['a link with its address', '<a href="https://x.example/?a=1&amp;b=2">Confirm</a>', 'Confirm [https://x.example/?a=1&b=2]'],
        ['a link without text, a mail address, an anchor', '<a href="https://x.example"></a> <a href="mailto:a@x.example">Mail</a> <a href="#top">Top</a>', 'https://x.example Mail [a@x.example] Top'],
        ['lists, nested and numbered', '<ul><li>One</li><li>Two<ol><li>a</li><li>b</li></ol></li></ul>', ' * One\n * Two\n   1. a\n   2. b'],
        ['other numbering', '<ol type="a" start="2"><li>x</li><li>y</li></ol><ol type="I"><li>z</li></ol>', ' b. x\n c. y\n\n I. z'],
        ['images', '<img src="cid:logo" alt="Logo"><img alt="only alt">', 'Logo [cid:logo]only alt'],
        ['a quote and preformatted text', '<blockquote><p>a</p><p>b</p></blockquote><pre>x\n  y</pre>', '> a\n> \n> b\n\nx\n  y'],
        ['entities', '&euro;5 &lt;b&gt; &#39;q&#x27; caf&eacute; &hellip; &unknown;', "€5 <b> 'q' café … &unknown;"],
        ['one word across tags', '<b>12</b>34<i>56</i>', '123456'],
        ['no style, script, comment or head', '<html><head><title>T</title><style>p{}</style></head><body><!-- c --><script>x</script>text</body></html>', 'text'],
        ['unclosed elements', '<p>a<p>b<ul><li>c<li>d', 'a\n\nb\n\n * c\n * d'],
        ['broken markup', 'a < b </i><b x="1" y>c</b> <', 'a < b c <'],
        ['a tag that never ends', 'before <a href="x', 'before'],
        ['nothing', '', ''],
    ])('%s', (_name, html, text) => expect(htmlToText(html)).toBe(text));

    test('long lines wrap at 80 columns, long words and addresses stay whole', () => {
        const lines = htmlToText(`<p>${'word '.repeat(60)}</p>`).split('\n');
        expect(lines).toHaveLength(4);
        for (const line of lines) expect(line.length).toBeLessThanOrEqual(80);
        const address = `https://x.example/reset?token=${'a1b2'.repeat(40)}`;
        expect(htmlToText(`<a href="${address}">Reset</a>`)).toContain(address);
    });

    // The parsers this replaced needed time that grew with the square of the input for some of these, or ran out
    // of stack. Twice the input must take about twice the time: the limit leaves room for a slow machine, but
    // none for a square, which would be a hundred times over it.
    describe('takes time in proportion to its size, whatever the shape', () => {
        const SIZE = 1_000_000;
        const fill = (unit: string) => unit.repeat(Math.ceil(SIZE / unit.length));
        test.each([
            ['deeply nested elements', `${fill('<b>')}x`],
            ['deeply nested blocks', `${fill('<div>')}x`],
            ['deeply nested blocks with text', `${fill('<div>a')}x`],
            ['deeply nested and closed', `${'<div>'.repeat(90_000)}x${'</div>'.repeat(90_000)}`],
            ['deeply nested lists', `${fill('<ul><li>a')}x`],
            ['deeply nested quotes', `${fill('<blockquote>a')}x`],
            ['nested quotes around many lines', `${'<blockquote>'.repeat(900)}${fill('a<br>')}`],
            ['many siblings', fill('<i>x</i>')],
            ['many list items', `<ol>${fill('<li>x</li>')}</ol>`],
            ['many unclosed cells', `<table>${fill('<tr><td>x')}`],
            ['many paragraphs', fill('<p>x')],
            ['end tags without a start', `${'<b>'.repeat(900)}${fill('</i>')}`],
            ['end tags of elements below the limit', `${fill('<b><i>')}${fill('</b>')}`],
            ['comments that never end', fill('<!-- ')],
            ['tags that never end', fill('<a ')],
            ['attributes that never end', fill('<a href="')],
            ['many attributes', `<a ${fill('b=1 ')}>x</a>`],
            ['many different attributes', `<a ${Array.from({ length: 100_000 }, (_, k) => `a${k}=1`).join(' ')}>x</a>`],
            ['titles that never end', `<title>${fill('</title')}`],
            ['scripts that never end', fill('<script></scrip')],
            ['lone brackets', fill('<')],
            ['entities that never end', fill('&')],
            ['long entities', fill('&#x000000000000')],
            ['one long word', fill('a')],
            ['one long word in pieces', fill('<b>a</b>')],
            ['only spaces', fill(' ')],
            ['many lines', fill('a\n')],
        ])('%s', (_name, html) => {
            const started = performance.now();
            const text = htmlToText(html);
            expect(performance.now() - started).toBeLessThan(4000);
            expect(typeof text).toBe('string');
        }, 20_000);
    });

    test('no text is lost below the depth that still gets a layout', () => {
        const text = htmlToText(`${'<div>'.repeat(5000)}deep${'</div>'.repeat(5000)}<p>after</p>`);
        expect(text).toContain('deep');
        expect(text).toContain('after');
        // The end tag of an element below the limit does not close the same element above it.
        expect(htmlToText(`<ul><li>a${'<b>'.repeat(1100)}<li></li> z`)).toBe('a z');
        // Lists and quotes lose their marks there, and an item still has its own line.
        const deep = '<b>'.repeat(1100);
        expect(htmlToText(`<ul><li>a</li><li>b</li></ul><blockquote>c</blockquote>${deep}`)).toBe('a\nb\n\nc');
        expect(htmlToText(`${'<ul><li>'.repeat(30)}<ul><li>code 1</li> <li>code 2</li></ul>`)).toMatch(/code 1\n +code 2$/);
    });

    test('lists nested without end give a text of about the size of the mail', () => {
        const html = '<ul><li>a'.repeat(100_000);
        expect(htmlToText(html).length).toBeLessThan(html.length);
    });
});
