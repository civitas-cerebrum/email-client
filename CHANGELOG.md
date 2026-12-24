# Changelog

## Unreleased

### Security

- **`npm audit` is clean for everyone who installs this package.** `mailparser` brings `html-to-text`, `htmlparser2` and a `domutils` with open advisories (GHSA-42h4-gpjh-8xhf and five others), and no version of it accepts a fixed one. This package now holds a copy of `mailparser` 3.15.9 (MIT, `dist/mailparser/LICENSE`) without those two, and turns HTML into text itself. The packages `mailparser` uses otherwise are ordinary dependencies, in the versions it names.
- **`npm audit` can't see the copy.** An advisory on `mailparser` itself won't show up in your project. A weekly check in this repository looks for one and fails.

### Changed

- Mails are read as before: 111 recorded mails, with every kind of mail found in review, give the same `subject`, `from`, `to`, `date`, `html` and `text` as in 0.0.10. The `text` of a mail with only HTML keeps its layout, except that:
  - HTML nested more than 1000 elements deep now has a `text`; it was empty.
  - Quotes and lists nested more than 30 levels deep lose their marks and indentation below that, not their text.
  - Broken markup such as `<!>` or a tag that never ends can give a slightly different `text`.
  - A list with letters or Roman numerals that starts outside 1 to 9999 shows plain numbers.
- `From: Shop @ Home <a@x.example>` has its address again on a fresh install. `mailparser` 3.15.9 with `nodemailer` 11 gave none.
- The time to turn HTML into text grows with its size only. It grew with the square of the nesting depth.
- Node.js 20.19 or later is required (`engines`).

### Removed

- The development dependency `jsdom`, which nothing used.
