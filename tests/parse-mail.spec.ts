import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parseMail } from '../src/parseMail';

type Fields = { subject: string; from: string; to: string; date?: number | null; html: string; text: string };
/**
 * Raw mails with what mailparser 3.14.1, used up to 0.0.10, made of them. `now` holds the fields that are
 * different on purpose; CHANGELOG.md names them.
 */
const RECORDED: { name: string; source: string; mailparser?: Fields; now?: Partial<Fields> }[] = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'mails.json'), 'utf8'));

const HEADER = 'From: a@x.example\r\nTo: b@x.example\r\nSubject: s\r\nDate: 1 Jan 2026 00:00:00 GMT\r\n';

describe('parsing a mail', () => {
    test.each(RECORDED.map(mail => [mail.name, mail] as const))('gives what it always gave: %s', async (_name, { source, mailparser, now }) => {
        const { date, ...rest } = await parseMail(Buffer.from(source, 'latin1'));
        const { date: expected, ...fields } = { ...mailparser, ...now } as Fields;
        expect(rest).toEqual(fields);
        expect(date?.getTime() ?? null).toBe(expected ?? null);
    });

    test('a mail that had text or HTML has it still', async () => {
        for (const { name, source, mailparser } of RECORDED) {
            const mail = await parseMail(Buffer.from(source, 'latin1'));
            if (mailparser?.text.trim()) expect(mail.text.trim(), name).not.toBe('');
            if (mailparser?.html.trim()) expect(mail.html.trim(), name).not.toBe('');
        }
    });

    test('a mail past the limits of the parser still gives its header', async () => {
        const depth = 3000;
        const opening = Array.from({ length: depth }, (_, k) => `Content-Type: multipart/mixed; boundary="n${k}"\r\n\r\n--n${k}\r\n`).join('');
        const mail = await parseMail(`${HEADER}${opening}Content-Type: text/plain\r\n\r\nx\r\n`);
        expect(mail).toMatchObject({ subject: 's', from: 'a@x.example', to: 'b@x.example' });
    });

    test.each([
        ['deeply nested HTML', `Content-Type: text/html\r\n\r\n${'<div>'.repeat(200_000)}code 123456`],
        ['a large HTML page', `Content-Type: text/html\r\n\r\n<table>${'<tr><td>cell &amp; text</td></tr>'.repeat(100_000)}</table>code 123456`],
    ])('%s is read fast', async (_name, mail) => {
        const started = performance.now();
        const { html, text } = await parseMail(HEADER + mail);
        expect(performance.now() - started).toBeLessThan(6000);
        expect(html).toContain('code 123456');
        expect(text).toContain('code 123456');
    }, 20_000);

    test('an image is written into the HTML once per reference, up to a total size', async () => {
        const image = Buffer.alloc(3_000_000, 1).toString('base64').replace(/(.{76})/g, '$1\r\n');
        const { html } = await parseMail(`${HEADER}Content-Type: multipart/related; boundary="r"\r\n\r\n--r\r\nContent-Type: text/html\r\n\r\n${'<img src="cid:i">'.repeat(50)}\r\n--r\r\nContent-Type: image/png\r\nContent-ID: <i>\r\nContent-Transfer-Encoding: base64\r\n\r\n${image}\r\n--r--\r\n`);
        expect(html).toContain('data:image/png;base64,');
        expect(html).toContain('cid:i');
        expect(html.length).toBeLessThan(21 * 1024 * 1024);
    });
});
