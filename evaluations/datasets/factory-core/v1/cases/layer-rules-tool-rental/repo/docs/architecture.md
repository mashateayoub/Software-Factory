# Architecture

The code has five layers, one folder each:

| Folder       | What is in it                                                     |
| ------------ | ----------------------------------------------------------------- |
| `src/shared` | small helpers without any knowledge of rentals                    |
| `src/domain` | tools, customers, rentals, prices; pure calculations              |
| `src/app`    | use cases; `src/app/ports` describes what they need from outside  |
| `src/infra`  | files and mail; implements the ports                              |
| `src/api`    | HTTP                                                              |

## Rules

Files may always import from their own layer. Everything else is listed here.

- **R1** `src/domain` may import from `src/shared`, and from no other layer.
- **R2** `src/app` may import from `src/domain` and `src/shared`, and from no other layer.
- **R3** `src/infra` may import from `src/domain`, `src/shared` and `src/app/ports`. The rest of `src/app` and
  `src/api` are closed to it.
- **R4** `src/api` may import from `src/app` and `src/shared`, and from no other layer.
- **R5** `src/shared` imports from no other layer.
- **R6** `node:fs`, `node:fs/promises` and `node:http` are used only in `src/infra`. All other Node modules are
  free to use everywhere.

There are two exceptions:

- `src/api/container.js` puts the application together. R4 does not apply to it.
- `src/api/server.js` may use `node:http`.

## What counts as an import

- `import ... from '...'`, `import '...'`, `export ... from '...'`, and `import('...')` with a fixed text.
- A type in a comment, such as `@param {import('./x.js').X}`, does not count. Neither does code that is
  commented out.
- Only files below `src/` are looked at. Tests may import what they want.
- Importing an `index.js` is an import of that `index.js`, and through it, indirectly, of the files that it
  exports from.
