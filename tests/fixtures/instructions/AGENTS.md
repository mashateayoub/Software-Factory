<!-- software-factory:begin -->
<!-- Written by the Software Factory from the project knowledge. Change it there; text outside these markers is yours. -->

# Tiny Repo

## Checks

Run these before you call a change finished:

```sh
node --test
```

## Architecture rules

- `src/**` must not import `npm:fs`. Keep it pure.

## Conventions

### Named exports

Applies to: `src/**`

#### Why
See src/math.js and ~/notes. token [REDACTED_GITHUB_TOKEN]

## Decisions

### Pure helpers

No I/O.

<!-- software-factory:end -->
