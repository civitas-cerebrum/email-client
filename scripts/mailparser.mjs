// The copy of mailparser in src/mailparser: taken from the published package by this script, never edited by hand.
//
//   node scripts/mailparser.mjs update <version>   takes the files of that version
//   node scripts/mailparser.mjs check              compares the copy with the published package (weekly, audit.yml)
//   node scripts/mailparser.mjs build              puts the copy into dist, with its licence (npm run build)
//
// The edits below are the only differences. They replace html-to-text and htmlparser2, which bring a `domutils`
// with known vulnerabilities, by src/htmlToText.ts. An edit whose text is not found exactly once stops the script:
// mailparser changed there, and somebody has to look.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REGISTRY = 'https://registry.npmjs.org';
export const COPY = fileURLToPath(new URL('../src/mailparser/', import.meta.url));

/** file, what mailparser has, what the copy has */
export const EDITS = [
    ['mail-parser.js', `import { htmlToText } from 'html-to-text';\n`, `import { htmlToText } from '../htmlToText.js';\n`],
    ['mail-parser.js', `import { Parser as HtmlParser } from 'htmlparser2';\n`, `/* htmlparser2 is not used in this copy */\n`],
    // The converter limits the depth itself, and keeps the text of what lies deeper.
    ['mail-parser.js', `else if (exceedsHtmlNestingDepth(node.textContent, MAX_HTML_NESTING_DEPTH)) {`, `else if (false /* src/htmlToText.ts has its own limit */) {`],
    [
        'mail-parser.js',
        `    const parser = new HtmlParser({
        onopentag() {
            if (++depth > maxDepth) {
                exceeded = true;
                // nothing is read past this point, end() does not flush a paused parser
                parser.pause();
            }
        },
        onclosetag() {
            depth--;
        }
    });
    parser.end(html);
`,
        `    /* htmlparser2 is not used in this copy, and this function is not called */\n`,
    ],
];

const sha256 = text => createHash('sha256').update(text).digest('hex');

function replaceOnce(text, from, to, name) {
    if (text.split(from).length !== 2) throw new Error(`${name}: expected exactly once: ${from.trim().split('\n')[0]}`);
    return text.replace(from, () => to);
}

const edited = (name, text) => EDITS.filter(([file]) => file === name).reduce((all, [, from, to]) => replaceOnce(all, from, to, name), text);
/** The file as mailparser published it, made from the copy. */
export const original = (name, text) => EDITS.filter(([file]) => file === name).reduce((all, [, from, to]) => replaceOnce(all, to, from, name), text);

/** What is different between the copy and SOURCE.json, which holds the checksums of the published files. Needs no network. */
export function differences(directory = COPY) {
    const { files } = JSON.parse(readFileSync(join(directory, 'SOURCE.json'), 'utf8'));
    const found = readdirSync(directory).filter(name => name !== 'SOURCE.json');
    const problems = found.filter(name => !(name in files)).map(name => `${name}: not a file of mailparser`);
    for (const [name, checksum] of Object.entries(files)) {
        if (!found.includes(name)) problems.push(`${name}: missing`);
        else {
            try {
                if (sha256(original(name, readFileSync(join(directory, name), 'utf8'))) !== checksum) problems.push(`${name}: changed by hand`);
            } catch (error) {
                problems.push(error.message);
            }
        }
    }
    return problems;
}

async function json(url, options) {
    const response = await fetch(url, options);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.json();
}

/** The published files that belong in the copy, after the package matched its checksum. */
async function published(version, expected) {
    const { dist, dependencies } = await json(`${REGISTRY}/mailparser/${version}`);
    const integrity = expected ?? dist.integrity;
    const response = await fetch(`${REGISTRY}/mailparser/-/mailparser-${version}.tgz`);
    if (!response.ok) throw new Error(`mailparser ${version}: ${response.status}`);
    const archive = Buffer.from(await response.arrayBuffer());
    const actual = `sha512-${createHash('sha512').update(archive).digest('base64')}`;
    if (actual !== integrity) throw new Error(`mailparser ${version}: checksum ${actual}, expected ${integrity}`);
    const directory = mkdtempSync(join(tmpdir(), 'mailparser-'));
    try {
        writeFileSync(join(directory, 'package.tgz'), archive);
        execFileSync('tar', ['-xzf', 'package.tgz'], { cwd: directory });
        const modules = join(directory, 'package', 'dist', 'esm');
        const files = Object.fromEntries(readdirSync(modules).filter(name => name !== 'package.json').sort().map(name => [name, readFileSync(join(modules, name), 'utf8')]));
        files.LICENSE = readFileSync(join(directory, 'package', 'LICENSE'), 'utf8');
        return { integrity, dependencies, files };
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
}

async function update(version) {
    if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error('Name the version, for example: update 3.15.9');
    const { integrity, dependencies, files } = await published(version);
    // Everything is prepared before the old copy goes.
    const copies = Object.entries(files).map(([name, text]) => [name, edited(name, text)]);
    rmSync(COPY, { recursive: true, force: true });
    mkdirSync(COPY, { recursive: true });
    for (const [name, text] of copies) writeFileSync(join(COPY, name), text);
    const source = { package: 'mailparser', version, integrity, dependencies, files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha256(text)])) };
    writeFileSync(join(COPY, 'SOURCE.json'), `${JSON.stringify(source, null, 2)}\n`);
    console.log(`src/mailparser is mailparser ${version} now. It asks for these packages; keep package.json in step:`);
    console.log(JSON.stringify(dependencies, null, 2));
}

const isNewer = (a, b) => {
    const [x, y] = [a, b].map(version => version.split('.').map(Number));
    const k = x.findIndex((part, index) => part !== y[index]);
    return k !== -1 && x[k] > y[k];
};

/** What the weekly run says: `errors` make it red, `warnings` do not. */
export function verdict({ version, latest, problems, advisories }) {
    return {
        errors: [
            ...problems.map(problem => `The copy in src/mailparser is not mailparser ${version}: ${problem}`),
            ...advisories.map(({ title, url, severity }) => `mailparser ${version} has a ${severity} advisory, which npm audit can't see: ${title} ${url}`),
        ],
        warnings: isNewer(latest, version) ? [`mailparser ${latest} is out, the copy is ${version}. To take it over: node scripts/mailparser.mjs update ${latest}`] : [],
    };
}

async function check() {
    const { version, integrity, files } = JSON.parse(readFileSync(join(COPY, 'SOURCE.json'), 'utf8'));
    const upstream = await published(version, integrity);
    const problems = differences();
    if (JSON.stringify(Object.entries(upstream.files).map(([name, text]) => [name, sha256(text)])) !== JSON.stringify(Object.entries(files))) problems.push('SOURCE.json has other checksums than the published files');
    const { version: latest } = await json(`${REGISTRY}/mailparser/latest`);
    const found = await json(`${REGISTRY}/-/npm/v1/security/advisories/bulk`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mailparser: [version] }) });
    const { errors, warnings } = verdict({ version, latest, problems, advisories: found.mailparser ?? [] });
    const mark = process.env.GITHUB_ACTIONS ? level => `::${level}::` : level => `${level}: `;
    for (const text of warnings) console.log(mark('warning') + text);
    for (const text of errors) console.log(mark('error') + text);
    if (errors.length > 0) process.exitCode = 1;
    else console.log(`src/mailparser is mailparser ${version}, with ${EDITS.length} edits and nothing else. No advisory.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
    const [command, version] = process.argv.slice(2);
    if (command === 'update') await update(version);
    else if (command === 'check') await check();
    else if (command === 'build') cpSync(COPY, fileURLToPath(new URL('../dist/mailparser/', import.meta.url)), { recursive: true, filter: path => !/\.d\.ts$|SOURCE\.json$/.test(path) });
    else throw new Error('Use: update <version>, check, or build');
}
