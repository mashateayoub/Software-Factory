# Building plans

Architects upload plans (PDF) for building applications; the office opens them in the browser.

A request goes through two parts:

1. `gateway/` is the entry point for all our services. It checks size and content type of a request and passes it
   on. It belongs to the platform team, see [gateway/README.md](gateway/README.md).
2. `src/` is this service. It stores the plans.

`gateway/gateway.js` can be called in tests like the real entry point: `send(app, { method, path, headers, body })`.
