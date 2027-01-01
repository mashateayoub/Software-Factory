# Wholesale office

Back office of a food wholesaler: orders, invoices, freight, stock and quality. No packages, only Node 20.

    npm test                                   run the tests
    node src/cli.js <export> <rows.json>       print one CSV export

- `src/core` has what every module uses: tables, validation, dates, money, CSV, events and the router.
- `src/modules/<name>` is one part of the business. Each has the same files: `schema.js` (fields and states),
  `repository.js` (queries), `service.js` (rules), `routes.js` (HTTP) and `index.js` (puts it together). Modules
  that the accountants or partners get lists from also have an `export.js`.
- `src/exports.js` lists all CSV exports; `src/app.js` starts all modules.

[docs/conventions.md](docs/conventions.md) explains units and exports.
