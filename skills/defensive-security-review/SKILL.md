---
id: defensive-security-review
name: Defensive security review
description: Find the ways a change can be misused, and close them
version: 1
triggers:
  roles: ['security-engineer', 'independent-reviewer']
  taskKinds: []
  paths: []
inputs: What the change lets in, what it protects, and who may do what
outputs: Findings with the attack, the place in the code and the fix
tools: ['read-files', 'run-commands']
validation:
  - Each finding says who attacks, how, and what they gain
  - Each finding names a place in the code and a concrete fix
  - Areas that were checked without a finding are listed
security: instructions-only
---

Work on this project only, and only to defend it. Do not attack running systems.

1. List what enters: requests, files, messages, environment, output of other services and of AI models. All of it is untrusted.
2. Follow each input to where it is used: SQL, shell, file paths, HTML, templates, regular expressions, outgoing addresses, logs.
3. Check permission on the server for every action and for the object itself, not only for the page or the role.
4. Look for secrets in code, logs, error messages, addresses and test data.
5. Check sessions and tokens: lifetime, rotation, cookie flags, comparison in constant time, signature before content.
6. Check limits: size, count, rate, time, and what happens when they are reached.
7. Check what happens twice or at the same time: repeated payments, races between check and use.
8. For new dependencies: who maintains them, what runs at installation, and whether they are needed.
9. Report what a realistic attacker would do first. Do not report theory without a way to reach it.
