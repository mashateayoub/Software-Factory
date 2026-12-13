---
id: e2e-tests
name: End-to-end tests
description: Test what people do through the real interface
version: 1
triggers:
  roles: ['frontend-engineer', 'qa-engineer', 'independent-reviewer']
  taskKinds: []
  paths: ['**/e2e/**', '**/*.e2e.*', '**/playwright*']
inputs: The journeys that must never break
outputs: A few stable tests of whole journeys against a running system
tools: ['read-files', 'edit-files', 'run-commands']
validation:
  - Each test starts from its own data and can run alone and in parallel
  - There is no fixed waiting time
  - A failure leaves a trace or a screenshot
security: instructions-only
---

1. Test journeys, not details: signing in, the main task, paying, undoing. Details belong in unit tests.
2. Find elements by role, label or visible text. Use a test id only where there is neither.
3. Wait for what a person would see. Never sleep for a fixed time.
4. Create the data of a test through the API or the database, with unique names. Never rely on another test.
5. Check the outcome a person cares about, and that it is still there after a reload.
6. Include one failure per journey: an invalid input, a lost connection, a missing permission.
7. Replace only systems you do not own, at the network edge.
8. Keep a trace, a screenshot and the console output when a test fails.
9. A test that fails sometimes is a defect. Find the race, do not add a retry.
