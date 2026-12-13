---
id: unit-tests
name: Unit tests
description: Write small tests that fail for the right reason
version: 1
triggers:
  roles: []
  taskKinds: ['feature', 'fix', 'refactor', 'test']
  paths: ['**/*.test.*', '**/*.spec.*', '**/test/**', '**/tests/**', 'src/**']
inputs: The behaviour to prove, including its limits
outputs: Tests that describe behaviour and fail when it breaks
tools: ['read-files', 'edit-files', 'run-commands']
validation:
  - Each test fails when the behaviour it names is broken
  - No test depends on time, order, the network or another test
  - Names say what is expected, not what is called
security: instructions-only
---

1. Test what the code promises to its callers, not how it does it. A refactoring should not break a test.
2. See each new test fail once. A test that cannot fail proves nothing.
3. One behaviour per test: arrange, act, assert. Name it as a sentence about the result.
4. Cover the limits: empty, one, many, the largest allowed value, just beyond it, invalid input, and the failure of a dependency.
5. Replace only what is slow, random or outside your control: time, network, randomness. Use the real code for the rest.
6. Compare whole values where that is readable, so that an unexpected change shows up.
7. Use tables of cases for rules with many inputs.
8. Never remove, skip or loosen an existing test to make a change pass. If behaviour is meant to change, say so.
