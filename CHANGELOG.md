# Changelog

## 0.1.0 (2026-12-24)

No findings in `npm audit` any more, and the API is the same. `^0.0.10` never picks up this version: set the range to `^0.1.0`.

**Check before you update:**

- Node.js 20.19 or later is required.
- The `text` of a mail that has only HTML is now made by this package instead of `html-to-text`. The layout is the same for well-formed HTML; a test that compares the `text` of broken or very deeply nested HTML can see a difference.
- A few malformed senders have no address, and many usual ones have theirs back. Both lists are below.

### Security

- **`npm audit` is clean for everyone who installs this package.** `mailparser`, which 0.0.10 depends on, brings `html-to-text`, `htmlparser2` and a `domutils` with open advisories (GHSA-42h4-gpjh-8xhf and five others), and no version of it accepts a fixed one. This package now holds a copy of `mailparser` 3.15.9 (MIT, `dist/mailparser/LICENSE`) without those two, and turns HTML into text itself. The packages `mailparser` uses otherwise are ordinary dependencies, in the versions it names.
- **`npm audit` can't see the copy.** An advisory on `mailparser` itself won't show up in your project. A weekly check in this repository looks for one and fails. A fix in `mailparser`, or in a package it uses, now reaches you only with a new version of this package.

### Changed

- Mails are read as before: 120 recorded mails give the same `subject`, `from`, `to`, `date`, `html` and `text` as in 0.0.10 with the same `nodemailer`. The `text` of a mail with only HTML keeps its layout, except that:
  - HTML nested more than 1000 elements deep now has a `text`; it was empty. Its lists and quotes have no marks or indentation.
  - Quotes and lists nested more than 30 levels deep lose their marks and indentation below that, not their text.
  - Broken markup such as `<!>` or a tag that never ends can give a slightly different `text`.
  - A list with letters or Roman numerals that starts outside 1 to 9999 shows plain numbers.
- **Senders and recipients with an address again.** On a fresh install, 0.0.10 gets `mailparser` 3.15.9 with `nodemailer` 11, which finds no address in many usual forms. These have theirs back:
  - `support@shop.example <bounce@mail.shop.example>`, `john@doe.example via Shop <a@x.example>` and other unquoted names with an `@`, such as `Shop @ Home <a@x.example>`
  - `'a@b.example' <c@d.example>`
  - `<a@x.example> Ann`, `A <a@x.example> B` and `"a@x.example"`
- **Malformed senders without an address.** `nodemailer` 10.6.11, which a fresh install gets, finds none in these; 10.3.1 did:
  - `a@x.example b@x.example`
  - `<a@x.example> <b@x.example>`
  - `<b@x.example> a@evil.example`
  - `a@b@c.example`
  - `=?utf-8?Q?Shop_<x@y.example>?= <no-reply@shop.example>`
- The time to turn HTML into text grows with its size only. It grew with the square of the nesting depth. Lists and quotes nested up to 30 deep around many lines still cost much memory, as before.
- `engines` names Node.js 20.19 or later. `package.json` named no version before.

### Removed

- The development dependency `jsdom`, which nothing used.
