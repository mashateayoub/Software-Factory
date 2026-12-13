---
id: api-design
name: API design
description: Design and change HTTP endpoints that callers can rely on
version: 1
triggers:
  roles: ['backend-engineer', 'technical-lead', 'independent-reviewer']
  taskKinds: []
  paths: ['**/*controller*', '**/*route*', '**/api/**', '**/openapi*']
inputs: The callers of the endpoint and the approved contract, if there is one
outputs: An endpoint whose behaviour, errors and limits are described and tested
tools: ['read-files', 'edit-files', 'run-commands']
validation:
  - Every input is validated at the edge, and an invalid one answers 4xx with a reason
  - A test covers success, invalid input, missing permission and a missing resource
  - Existing callers keep working, or the break is stated
security: instructions-only
---

1. Read the existing endpoints first. Follow their naming, error format, paging and authentication.
2. Name resources with plural nouns. Use GET for reading only, POST to create or start, PUT or PATCH to change, DELETE to remove.
3. Validate path, query and body with the project's schema library before any logic runs. Reject unknown input where the project does.
4. Choose status codes by meaning: 400 invalid, 401 not signed in, 403 not allowed, 404 missing (also when the caller must not know it exists), 409 conflict with the current state, 422 only if the project already uses it.
5. Make a repeated request safe where a caller may retry: an idempotency key, or a unique constraint with a clear answer.
6. Limit every list: a default and a maximum page size, and a stable order.
7. Add fields rather than changing or removing them. A removed or renamed field is a breaking change.
8. Never return internal errors, stack traces, or fields the caller did not ask for and may not see.
9. Update the API description together with the code.
