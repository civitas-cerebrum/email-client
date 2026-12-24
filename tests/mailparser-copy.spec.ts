import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, onTestFinished, test } from 'vitest';
// @ts-expect-error a script without types
import { COPY, differences, EDITS, original, verdict } from '../scripts/mailparser.mjs';

const SOURCE = JSON.parse(readFileSync(join(COPY, 'SOURCE.json'), 'utf8'));
const PACKAGE = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'));

/** The problems found in a copy after `change`. */
function after(change: (file: (name: string) => string) => void): string[] {
    const directory = mkdtempSync(join(tmpdir(), 'mailparser-copy-'));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    cpSync(COPY, directory, { recursive: true });
    change(name => join(directory, name));
    return differences(directory);
}

describe('the copy of mailparser', () => {
    test('is what mailparser published, apart from the edits in the script', () => {
        expect(differences()).toEqual([]);
        expect(SOURCE.files).toHaveProperty('LICENSE');
    });

    test('is not accepted after any other change', () => {
        const append = (name: string) => after(file => writeFileSync(file(name), `${readFileSync(file(name), 'utf8')}\n`));
        for (const name of Object.keys(SOURCE.files)) expect(append(name), name).toEqual([`${name}: changed by hand`]);
        expect(after(file => rmSync(file('LICENSE')))).toEqual(['LICENSE: missing']);
        expect(after(file => writeFileSync(file('extra.js'), ''))).toEqual(['extra.js: not a file of mailparser']);
        expect(after(file => writeFileSync(file('mail-parser.js'), original('mail-parser.js', readFileSync(file('mail-parser.js'), 'utf8'))))[0]).toMatch(/^mail-parser\.js: expected exactly once/);
    });

    test('imports neither html-to-text nor htmlparser2', () => {
        expect(EDITS).toHaveLength(4);
        const imported = Object.keys(SOURCE.files).filter(name => /\.c?js$/.test(name)).flatMap(name => [...readFileSync(join(COPY, name), 'utf8').matchAll(/(?:^import .*?from |require\()'([^']+)'/gm)].map(match => match[1]!));
        expect(imported).toContain('libmime');
        expect(imported.filter(name => /html-to-text|htmlparser2/.test(name))).toEqual([]);
        const packages = imported.filter(name => !/^(\.|node:)/.test(name)).map(name => name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/'));
        for (const name of packages) expect(PACKAGE.dependencies, name).toHaveProperty([name]);
    });

    // mailparser names exact versions and is tested with those: mailsplit 5.4.33 reads a broken header line
    // differently from 5.4.32. nodemailer is this package's own version: 11 gives no address for `Shop @ Home <a@x.example>`.
    test('uses the versions of the other packages that mailparser names', () => {
        const { 'html-to-text': _converter, htmlparser2: _parser, nodemailer: _nodemailer, ...others } = SOURCE.dependencies;
        expect(PACKAGE.dependencies).toMatchObject(others);
    });
});

describe('the weekly check', () => {
    const FINE = { version: '3.15.9', latest: '3.15.9', problems: [], advisories: [] };

    test('is silent when nothing happened', () => expect(verdict(FINE)).toEqual({ errors: [], warnings: [] }));

    test('warns about a newer version, and does not fail', () => {
        for (const latest of ['3.15.10', '3.16.0', '4.0.0']) {
            const { errors, warnings } = verdict({ ...FINE, latest });
            expect(errors).toEqual([]);
            expect(warnings).toEqual([expect.stringContaining(`update ${latest}`)]);
        }
        expect(verdict({ ...FINE, latest: '3.14.10' }).warnings).toEqual([]);
    });

    test('fails on an advisory and on a changed copy', () => {
        expect(verdict({ ...FINE, advisories: [{ title: 'Bad', url: 'https://x.example', severity: 'low' }] }).errors).toHaveLength(1);
        expect(verdict({ ...FINE, problems: ['index.js: changed by hand'] }).errors).toHaveLength(1);
    });
});
