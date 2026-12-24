import { decodeHTML, decodeHTMLAttribute } from 'entities';

// The plain text of an HTML-only mail: `ReceivedEmail.text` when the sender wrote no text part.
//
// The layout is the one html-to-text (MIT) gave through mailparser until 0.0.10, so that a test which reads
// `text` keeps working: 80 columns, headings in capitals, `text [address]` for links, ` * ` for list items.
//
// Every step reads its input once. The parser never goes back, open elements are counted per name, and
// layout that repeats the text of a block (lists, quotes) is limited in depth. A mail of any shape is
// converted in time proportional to its size; tests/html-to-text.spec.ts holds that.

const WIDTH = 80;
/** HTML nested deeper had no text before, and no real mail comes near it. It is read again, down to FLAT_DEPTH. */
const MAX_DEPTH = 1000;
/** Elements below this depth keep their text but no layout of their own. Far fewer levels, so it needs little stack. */
const FLAT_DEPTH = 200;
/**
 * Lists and quotes below this depth are laid out as plain blocks: each level prefixes every line again.
 * In HTML deeper than MAX_DEPTH every list and quote is.
 */
const MAX_PREFIXED_DEPTH = 30;
/** Longer input is cut, as before. */
const MAX_LENGTH = 1 << 24;

type Element = { name: string; attributes: Record<string, string>; children: Node[] };
type Node = Element | string;

// ── reading: HTML to a tree, the way mail readers forgive it ──

const VOID = new Set(['area', 'base', 'basefont', 'br', 'col', 'command', 'embed', 'frame', 'hr', 'img', 'input', 'isindex', 'keygen', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
/** Elements whose content is not markup. The text of the first two is not shown. */
const RAW = new Set(['script', 'style', 'title', 'textarea', 'xmp']);
const HIDDEN = new Set(['script', 'style']);

const P = ['p'];
const FORM = ['input', 'option', 'optgroup', 'select', 'button', 'datalist', 'textarea'];
/** An opening tag that ends the open element before it: `<li>` after `<li>`, `<div>` after `<p>`. The same pairs as in htmlparser2 (MIT). */
const CLOSES = new Map<string, Set<string>>([
    ...['address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul'].map(name => [name, P] as const),
    ...['select', 'input', 'output', 'button', 'datalist', 'textarea'].map(name => [name, FORM] as const),
    ['tr', ['tr', 'th', 'td']] as const,
    ['th', ['th']] as const,
    ['td', ['thead', 'th', 'td']] as const,
    ['tbody', ['thead', 'tbody']] as const,
    ['tfoot', ['thead', 'tbody']] as const,
    ['body', ['head', 'link', 'script']] as const,
    ['li', ['li']] as const,
    ['option', ['option']] as const,
    ['optgroup', ['optgroup', 'option']] as const,
    ['dd', ['dt', 'dd']] as const,
    ['dt', ['dt', 'dd']] as const,
    ['rt', ['rt', 'rp']] as const,
    ['rp', ['rt', 'rp']] as const,
].map(([name, closed]) => [name, new Set(closed)]));

const isSpace = (c: string) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';

/** The attributes of the tag that starts before `at`, where the tag ends, and whether as `/>`; undefined when it never ends. */
function readAttributes(html: string, at: number): { attributes: Record<string, string>; end: number; isSelfClosed: boolean } | undefined {
    const attributes: Record<string, string> = Object.create(null);
    let i = at;
    for (;;) {
        let isSelfClosed = false;
        for (; isSpace(html[i]!) || html[i] === '/'; i++) isSelfClosed ||= html[i] === '/';
        if (i >= html.length) return undefined;
        if (html[i] === '>') return { attributes, end: i + 1, isSelfClosed };
        const start = i++; // a name has at least one character, whatever it is
        while (i < html.length && !isSpace(html[i]!) && html[i] !== '/' && html[i] !== '>' && html[i] !== '=') i++;
        const name = html.slice(start, i).toLowerCase();
        while (isSpace(html[i]!)) i++;
        let value = '';
        if (html[i] === '=') {
            i++;
            while (isSpace(html[i]!)) i++;
            const quote = html[i];
            if (quote === '"' || quote === "'") {
                const end = html.indexOf(quote, i + 1);
                if (end === -1) return undefined;
                value = html.slice(i + 1, end);
                i = end + 1;
            } else {
                const from = i;
                while (i < html.length && !isSpace(html[i]!) && html[i] !== '>') i++;
                value = html.slice(from, i);
            }
        }
        if (!(name in attributes)) attributes[name] = decodeHTMLAttribute(value);
    }
}

/** The elements of a page. Below `maxDepth` nothing opens an element; with `isStrict` such a page gives undefined. */
function parse(html: string, maxDepth: number, isStrict: boolean): Node[] | undefined {
    let isTooDeep = false;
    const root: Element = { name: '', attributes: {}, children: [] };
    const open: Element[] = [root];
    /** How many elements of a name are open, so an end tag without a start is seen at once. */
    const count = new Map<string, number>();
    /** Start tags below `maxDepth`, which opened nothing; their end tags must not close anything either. */
    const flat = new Map<string, number>();
    const add = (counts: Map<string, number>, name: string, by: number) => counts.set(name, (counts.get(name) ?? 0) + by);
    const top = () => open[open.length - 1]!;
    const pop = () => add(count, open.pop()!.name, -1);
    const text = (value: string) => {
        if (value === '') return;
        const { children } = top();
        if (typeof children[children.length - 1] === 'string') children[children.length - 1] += value;
        else children.push(value);
    };
    const isOpen = (name: string) => (count.get(name) ?? 0) > 0;
    const start = (name: string, attributes: Record<string, string>, isSelfClosed = false) => {
        const closed = CLOSES.get(name);
        while (closed?.has(top().name)) pop();
        const element: Element = { name, attributes, children: [] };
        top().children.push(element);
        if (VOID.has(name)) return;
        if (open.length > maxDepth) {
            isTooDeep = true;
            return void add(flat, name, 1);
        }
        open.push(element);
        add(count, name, 1);
        // `/>` means something in XML only: `<div/>` opens a div.
        if (isSelfClosed && (isOpen('svg') || isOpen('math'))) pop();
    };
    const end = (name: string) => {
        if (name === 'br') return start('br', {});
        if ((flat.get(name) ?? 0) > 0) return void add(flat, name, -1);
        if (isOpen(name)) {
            while (top().name !== name) pop();
            pop();
        } else if (name === 'p') top().children.push({ name: 'p', attributes: {}, children: [] });
    };

    let i = 0;
    while (i < html.length) {
        if (isTooDeep && isStrict) return undefined;
        const tag = html.indexOf('<', i);
        if (tag === -1) {
            text(decodeHTML(html.slice(i)));
            break;
        }
        const next = html[tag + 1] ?? '';
        const isEnd = next === '/';
        let from = tag + (isEnd ? 2 : 1);
        while (isEnd && isSpace(html[from]!)) from++; // `</ p>` ends a paragraph
        if (isEnd && html[from] === '>') {
            text(decodeHTML(html.slice(i, from + 1)));
            i = from + 1;
            continue;
        }
        if (next === '!' || next === '?' || (isEnd && !/[a-z]/i.test(html[from] ?? ''))) {
            // A comment, a declaration or a broken end tag. One that never ends hides the rest, as in a browser.
            text(decodeHTML(html.slice(i, tag)));
            // `<!-->` is a whole comment: the dashes that open it may close it too.
            const ending = html.startsWith('<!--', tag) ? '-->' : html.startsWith('<![CDATA[', tag) ? ']]>' : '>';
            const close = html.indexOf(ending, tag + 2);
            if (close === -1) break;
            // Kept as an empty element: between list items it has always counted as one.
            if (next !== '/') top().children.push({ name: '!', attributes: {}, children: [] });
            i = close + ending.length;
            continue;
        }
        if (!isEnd && !/[a-z]/i.test(next)) {
            text(decodeHTML(html.slice(i, tag + 1)));
            i = tag + 1;
            continue;
        }
        text(decodeHTML(html.slice(i, tag)));
        let at = from;
        while (at < html.length && !isSpace(html[at]!) && html[at] !== '/' && html[at] !== '>') at++;
        const name = html.slice(from, at).toLowerCase();
        if (isEnd) {
            const close = html.indexOf('>', at);
            if (close === -1) break;
            end(name);
            i = close + 1;
            continue;
        }
        const read = readAttributes(html, at);
        if (!read) break;
        i = read.end;
        start(name, read.attributes, read.isSelfClosed);
        // After `<title/>` comes markup again, as XHTML means it.
        if (!RAW.has(name) || read.isSelfClosed) continue;
        const endTag = new RegExp(`</${name}(?=[\\s>])`, 'gi');
        endTag.lastIndex = i;
        const found = endTag.exec(html);
        const content = html.slice(i, found ? found.index : html.length);
        if (!HIDDEN.has(name)) text(name === 'title' ? decodeHTML(content) : content);
        const close = found ? html.indexOf('>', found.index) : -1;
        if (close === -1) break;
        i = close + 1;
        end(name);
    }
    return isTooDeep && isStrict ? undefined : root.children;
}

/** The `<body>` elements, or everything when there is none. */
function bodyOf(nodes: Node[]): Node[] {
    const bodies: Node[] = [];
    const pending: Node[] = [...nodes].reverse();
    while (pending.length > 0) {
        const node = pending.pop()!;
        if (typeof node === 'string') continue;
        if (node.name === 'body') bodies.push(node);
        else for (let k = node.children.length - 1; k >= 0; k--) pending.push(node.children[k]!);
    }
    return bodies.length > 0 ? bodies : nodes;
}

// ── writing: blocks of wrapped lines ──

const WORDS = /[^ \t\r\n\f\u200b]+/g;
const STARTS_WITH_SPACE = /^[ \t\r\n\f\u200b]/;
const ENDS_WITH_SPACE = /[ \t\r\n\f\u200b]$/;

/** A block under construction: finished text, then the lines still being filled. */
class Block {
    text = '';
    private lines: string[] = [];
    private words: string[] = [];
    private room: number;
    private pendingSpace = false;
    private mayBreak = false;
    /** Line breaks owed before whatever comes next. */
    owed = 0;

    constructor(readonly width: number, public before: number, readonly isPre: boolean) {
        this.room = width;
    }

    private push(word: string) {
        if (this.room <= 0) this.newLine();
        const cost = word.length + (this.words.length > 0 ? 1 : 0);
        if (cost > this.room && this.words.length > 0) {
            this.newLine();
            this.words.push(word);
            this.room -= word.length;
        } else {
            this.words.push(word);
            this.room -= cost;
        }
    }

    /** Continues the last word: `<b>1</b>23` is one word. */
    private extend(word: string) {
        if (this.mayBreak && word.length > this.room) {
            this.mayBreak = false;
            return this.push(word);
        }
        const last = this.words.pop();
        if (last === undefined) return this.push(word);
        this.room += last.length + (this.words.length > 0 ? 1 : 0);
        this.push(last + word);
    }

    newLine(count = 1) {
        this.lines.push(this.words.join(' '));
        for (let k = 1; k < count; k++) this.lines.push('');
        this.words = [];
        this.room = this.width;
    }

    allowBreak() {
        this.mayBreak = true;
    }

    /** Adds running text; `change` is applied to each word. Returns whether there was one. */
    inline(value: string, change: (word: string) => string = word => word): boolean {
        const words = value.match(WORDS);
        if (value === '' || (this.owed > 0 && !words)) return false;
        if (this.owed > 0) this.newLine(this.owed);
        this.owed = 0;
        words?.forEach((word, k) => (k > 0 || this.pendingSpace || STARTS_WITH_SPACE.test(value) ? this.push(change(word)) : this.extend(change(word))));
        this.pendingSpace = (this.pendingSpace && !words) || ENDS_WITH_SPACE.test(value);
        return words !== null;
    }

    /** The whole text so far. The open lines become part of it. */
    finish(): string {
        if (this.lines.length > 0 || this.words.length > 0) {
            this.lines.push(this.words.join(' '));
            this.text += this.lines.join('\n');
            this.lines = [];
            this.words = [];
            this.room = this.width;
        }
        return this.text;
    }

    /** Adds a finished block with at least `before` and `after` line breaks around it. */
    append(block: string, before: number, after: number) {
        const breaks = Math.max(this.owed, before);
        if (this.finish() !== '') this.text += '\n'.repeat(breaks) + block;
        else {
            this.text = block;
            this.before = breaks;
        }
        this.owed = after;
    }
}

/** Line breaks before and after the elements that are blocks. */
const BLOCKS = new Map<string, [number, number]>([
    ...['article', 'aside', 'div', 'footer', 'form', 'header', 'main', 'nav', 'section'].map(name => [name, [1, 1]] as [string, [number, number]]),
    ...['h1', 'h2', 'h3'].map(name => [name, [3, 2]] as [string, [number, number]]),
    ...['h4', 'h5', 'h6', 'p', 'pre', 'table', 'blockquote'].map(name => [name, [2, 2]] as [string, [number, number]]),
]);

function trimLineBreaks(text: string): string {
    let from = 0;
    let to = text.length;
    while (from < to && text[from] === '\n') from++;
    while (to > from && text[to - 1] === '\n') to--;
    return text.slice(from, to);
}

function letters(index: number): string {
    let out = '';
    for (let n = index; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(97 + ((n - 1) % 26)) + out;
    return out;
}

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
function roman(index: number): string {
    let out = '';
    let n = index;
    for (const [value, sign] of ROMAN) for (; n >= value; n -= value) out += sign;
    return out;
}

function itemNumber(type: string | undefined, index: number): string {
    if (!Number.isInteger(index) || index < 1 || index > 9999) return String(index);
    switch (type) {
        case 'a': return letters(index);
        case 'A': return letters(index).toUpperCase();
        case 'i': return roman(index);
        case 'I': return roman(index).toUpperCase();
        default: return String(index);
    }
}

class Writer {
    private block = new Block(WIDTH, 1, false);
    private capitals = 0;
    /** Words written so far, for a link to know whether it has any text. */
    private words = 0;
    private prefixed = 0;

    constructor(private readonly maxPrefixed: number) {}

    write(nodes: Node[]): string {
        this.nodes(nodes, '');
        return this.block.finish();
    }

    private nodes(nodes: Node[], parent: string) {
        for (const node of nodes) {
            if (typeof node === 'string') this.text(node);
            else this.element(node, parent);
        }
    }

    private text(value: string) {
        if (this.block.isPre) this.block.text += value;
        else if (this.block.inline(value, this.capitals > 0 ? word => word.toUpperCase() : undefined)) this.words++;
    }

    /** Addresses and image texts, which keep their capitals. */
    private verbatim(value: string) {
        if (this.block.isPre) this.block.text += value;
        else this.block.inline(value);
    }

    private inBlock(before: number, after: number, reserved: number, isPre: boolean, content: () => void, finish = (text: string) => text) {
        const outer = this.block;
        const inner = new Block(Math.max(20, outer.width - reserved), before, isPre || outer.isPre);
        this.block = inner;
        content();
        this.block = outer;
        const text = finish(inner.finish());
        outer.append(text, inner.before, Math.max(inner.owed, after));
    }

    private element(element: Element, parent: string) {
        const { name, attributes, children } = element;
        const content = () => this.nodes(children, name);
        switch (name) {
            case 'script':
            case 'style':
                return;
            case 'br':
                if (this.block.isPre) this.block.text += '\n';
                else this.block.newLine();
                return;
            case 'wbr':
                return this.block.allowBreak();
            case 'hr':
                return this.inBlock(2, 2, 0, false, () => this.text('-'.repeat(WIDTH)));
            case 'img': {
                const alt = attributes.alt ?? '';
                const src = attributes.src ? `[${attributes.src}]` : '';
                return this.verbatim(alt && src ? `${alt} ${src}` : alt || src);
            }
            case 'a': {
                const href = (attributes.href ?? '').replace(/^mailto:/, '');
                if (href === '' || href.startsWith('#')) return content();
                const before = this.words;
                content();
                return this.verbatim(this.words > before ? ` [${href}]` : href);
            }
            case 'ul':
            case 'ol':
                if (this.prefixed < this.maxPrefixed) return this.list(element, parent === 'li');
                return this.inBlock(1, 1, 0, false, content);
            case 'li':
                // An item of a list without marks still has its own line.
                if (this.prefixed < this.maxPrefixed || (parent !== 'ul' && parent !== 'ol')) return content();
                return this.inBlock(1, 1, 0, false, content);
            case 'blockquote':
                if (this.prefixed >= this.maxPrefixed) return this.inBlock(2, 2, 0, false, content);
                this.prefixed++;
                this.inBlock(2, 2, 2, false, content, text => `> ${trimLineBreaks(text).replace(/\n/g, '\n> ')}`);
                this.prefixed--;
                return;
        }
        const breaks = BLOCKS.get(name);
        if (!breaks) return content();
        const isHeading = /^h[1-6]$/.test(name);
        if (isHeading) this.capitals++;
        this.inBlock(breaks[0], breaks[1], 0, name === 'pre', content);
        if (isHeading) this.capitals--;
    }

    private list({ name, attributes, children }: Element, isNested: boolean) {
        let index = Number(attributes.start || '1');
        const items = children
            .filter(child => typeof child !== 'string' || /\S/.test(child))
            .map(node => {
                if (typeof node === 'string' || node.name !== 'li') return { node, prefix: '' };
                const prefix = name === 'ul' ? ' * ' : ` ${itemNumber(attributes.type, index++)}. `;
                return { node, prefix: isNested ? prefix.trimStart() : prefix };
            });
        if (items.length === 0) return;
        const indent = items.reduce((longest, item) => Math.max(longest, item.prefix.length), 0);
        const outer = this.block;
        const list = new Block(outer.width, isNested ? 1 : 2, outer.isPre);
        this.prefixed++;
        for (const { node, prefix } of items) {
            this.block = list;
            this.inBlock(1, 1, indent, false, () => this.nodes([node], name), text => prefix.padEnd(indent) + text.replace(/\n/g, `\n${' '.repeat(indent)}`));
        }
        this.prefixed--;
        this.block = outer;
        const text = list.finish();
        if (text !== '') outer.append(text, list.before, isNested ? 1 : 2);
    }
}

/** The readable text of an HTML document or fragment. */
export function htmlToText(html: string): string {
    const page = html.slice(0, MAX_LENGTH);
    const nodes = parse(page, MAX_DEPTH, true);
    if (nodes) return new Writer(MAX_PREFIXED_DEPTH).write(bodyOf(nodes));
    return new Writer(0).write(bodyOf(parse(page, FLAT_DEPTH, false)!));
}
