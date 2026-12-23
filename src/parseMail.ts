import PostalMime, { addressParser, type Address, type Attachment, type Email } from 'postal-mime';
import { htmlToText } from './htmlToText.js';

/** What the client reads from a raw mail. */
export type ParsedMail = { subject: string; from: string; to: string; date: Date | undefined; html: string; text: string };

/** The total length of images written into the HTML; further references stay `cid:` links. */
const MAX_INLINED_IMAGES = 20 * 1024 * 1024;

/** Parts within parts. The parser recurses, so this stays well below what the call stack holds. */
const MAX_NESTING = 1000;

const addresses = (list: Address[] | undefined): string => (list ?? []).map(entry => entry.address).filter(Boolean).join(', ');

/** Replaces `cid:` references to attached images by the images themselves, so the saved HTML shows them. */
function inlineImages(html: string, attachments: Attachment[]): string {
    const images = new Map<string, Attachment>();
    for (const attachment of attachments) {
        const id = attachment.contentId?.trim().replace(/^<|>$/g, '');
        if (id && /^image\/\w+$/i.test(attachment.mimeType) && !images.has(id)) images.set(id, attachment);
    }
    if (images.size === 0) return html;
    const urls = new Map<string, string>();
    let size = 0;
    return html.replace(/\bcid:([^'"\s]{1,256})/g, (reference, id: string) => {
        const image = images.get(id);
        if (!image) return reference;
        const url = urls.get(id) ?? `data:${image.mimeType};base64,${image.content as string}`;
        urls.set(id, url);
        if (size + url.length > MAX_INLINED_IMAGES) return reference;
        size += url.length;
        return url;
    });
}

/** The parser ends the last line of a part that the mail does not end; the mail's own text has no such line break. */
const asSent = (text: string | undefined, endsWithLineBreak: boolean): string => {
    const value = text ?? '';
    return endsWithLineBreak || !value.endsWith('\n') ? value : value.slice(0, -1);
};

/** Where the header of a mail ends: at its first empty line. */
const headerEnd = (raw: Buffer): number => /\r?\n\r?\n/.exec(raw.toString('latin1'))?.index ?? raw.length;

/**
 * The mail without the lines of its header that are no header. The parser takes the first of them for the start
 * of the body, and every header after it would be lost.
 */
function withCleanHeader(raw: Buffer): Buffer {
    const end = headerEnd(raw);
    const lines = raw.subarray(0, end).toString('latin1').split('\n');
    const isHeader = (line: string) => /^[!-9;-~]+[ \t]*:/.test(line);
    const kept = lines.filter((line, k) => isHeader(line) || (/^[ \t]/.test(line) && k > 0));
    return kept.length === lines.length ? raw : Buffer.concat([Buffer.from(kept.join('\n'), 'latin1'), raw.subarray(end)]);
}

/** The report of a mail that could not be delivered, which the parser returns as an attachment. */
function deliveryReports(attachments: Attachment[]): string {
    return attachments
        .filter(attachment => attachment.mimeType === 'message/delivery-status' && attachment.disposition !== 'attachment')
        .map(attachment => `\n${Buffer.from(attachment.content as string, 'base64').toString().replace(/\r\n/g, '\n')}`)
        .join('');
}

export async function parseMail(source: string | Buffer): Promise<ParsedMail> {
    const raw = withCleanHeader(typeof source === 'string' ? Buffer.from(source) : source);
    const options = { forceRfc822Attachments: true, attachmentEncoding: 'base64', maxNestingDepth: MAX_NESTING } as const;
    let mail: Email;
    try {
        mail = await PostalMime.parse(raw, options);
    } catch {
        // The parser refuses a mail past its limits: tens of thousands of parts, or parts nested by the thousand.
        // Its header is still worth more to a caller who waits for it than an exception.
        const header = Buffer.concat([raw.subarray(0, headerEnd(raw)), Buffer.from('\r\n\r\n')]);
        mail = await PostalMime.parse(header, options).catch(() => ({ headers: [], headerLines: [], attachments: [] }));
    }
    const endsWithLineBreak = raw.length === 0 || raw[raw.length - 1] === 0x0a;
    const html = asSent(mail.html, endsWithLineBreak);
    const date = mail.date === undefined ? undefined : new Date(mail.date);
    // A mail can have several authors; the parser returns the first.
    const senders = mail.headers.filter(header => header.key === 'from');
    const text = mail.text === undefined && html !== '' ? htmlToText(html) : asSent(mail.text, endsWithLineBreak);
    return {
        subject: mail.subject ?? '',
        from: senders.length === 1 ? addresses(addressParser(senders[0]!.value, { flatten: true })) : addresses(mail.from && [mail.from]),
        to: addresses(mail.to),
        date: date && !Number.isNaN(date.getTime()) ? date : undefined,
        html: inlineImages(html, mail.attachments),
        text: text + deliveryReports(mail.attachments),
    };
}
