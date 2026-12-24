import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { EmailClient } from '../src/EmailClient';

type Fields = { subject: string; from: string; to: string; date?: number; html: string; text: string };
/**
 * Raw mails with what version 0.0.10 made of them (mailparser 3.14.1, html-to-text 10.0.1), with nodemailer
 * 10.6.11, which reads the addresses. With 10.3.1 five malformed senders had an address; CHANGELOG.md names them.
 * A mail without a `date` has none it can read; the client gives it the current time.
 */
const RECORDED: { name: string; source: string; mail: Fields }[] = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'mails.json'), 'utf8'));

const directory = mkdtempSync(join(tmpdir(), 'recorded-mails-'));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const client = new EmailClient({ imap: { email: 'a@x.example', password: 'x', host: 'imap.x.example' } });
const read = (source: Buffer) => (client as any).parseMessage({ source }, directory);
const HEADER = 'From: a@x.example\r\nTo: b@x.example\r\nSubject: s\r\nDate: 1 Jan 2026 00:00:00 GMT\r\n';

describe('a mail is read as before', () => {
    test.each(RECORDED.map(mail => [mail.name, mail] as const))('%s', async (_name, { source, mail }) => {
        const { subject, from, to, date, html, text } = await read(Buffer.from(source, 'latin1'));
        expect({ subject, from, to, html, text }).toEqual({ subject: mail.subject, from: mail.from, to: mail.to, html: mail.html, text: mail.text });
        if (mail.date === undefined) expect(Math.abs(date.getTime() - Date.now())).toBeLessThan(60_000);
        else expect(date.getTime()).toBe(mail.date);
    });

    test.each([
        ['deeply nested HTML, which had no text before', `${'<div>'.repeat(200_000)}code 123456`],
        ['a large HTML page', `<table>${'<tr><td>cell &amp; text</td></tr>'.repeat(50_000)}</table>code 123456`],
    ])('%s', async (_name, html) => {
        const started = performance.now();
        const { text } = await read(Buffer.from(`${HEADER}Content-Type: text/html\r\n\r\n${html}`));
        expect(performance.now() - started).toBeLessThan(10_000);
        expect(text).toContain('code 123456');
    }, 30_000);
});
