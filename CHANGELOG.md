# Changelog

## Unreleased

### Changed

- **Mails are parsed by `postal-mime` instead of `mailparser`.**
  - **Why:** `mailparser` brings `html-to-text`, `htmlparser2` and `domutils`, and every `domutils` it can use has open advisories (GHSA-42h4-gpjh-8xhf and five others). There is no fixed version it accepts, so `npm audit` was red for everyone who installs this package. `postal-mime` has no dependencies.
  - **What stays:** the API, and `subject`, `from`, `to`, `date`, `html` and `text` of the mails in `tests/fixtures/mails.json`, which holds what `mailparser` made of each. The text of an HTML mail has the same layout as before (80 columns, headings in capitals, `text [address]` for links).
  - **What is different, all in unusual mails:**
    - An HTML mail with an attachment or an inline image and no text part now has a `text`; it was empty. So has one whose text part is blank.
    - In a mail with an HTML part and a separate text part after it (a mailing-list footer), `text` has the same words in a slightly different layout, and the parts in `html` are joined by a line break instead of `<br/>`. The same goes for `html` with two HTML parts.
    - `text` of a `format=flowed` mail ends with its last line break.
    - A multipart mail that names no boundary has its text; it was empty.
    - A subject with raw ISO-8859-1 characters is read as such, not as `�`.
    - A mail with thousands of parts is read, and one with parts nested by the thousand gives at least its header; both threw an exception.
    - Quotes and lists nested more than 30 levels deep lose their marks and indentation below that, not their text. HTML nested more than 1000 elements deep now has a `text`; it was empty.
- **The time to read a mail grows with its size only**, whatever its shape. Deeply nested HTML took time by the square of its depth.
- `postal-mime` and `entities` need Node.js 20.19 or later.

### Removed

- The development dependency `jsdom`, which nothing used.
