---
id: react-component
name: React component
description: Build a React component that is accessible and handles every state
version: 1
triggers:
  roles: ['frontend-engineer', 'independent-reviewer']
  taskKinds: []
  paths: ['**/*.tsx', '**/*.jsx']
inputs: What the person wants to do, the data, and the design system in use
outputs: A component with loading, empty, error and success states that works with a keyboard
tools: ['read-files', 'edit-files', 'run-commands']
validation:
  - Loading, empty, error and success are all visible and tested
  - Everything works with the keyboard, and each control has a name
  - Tests find elements by role or label, as a person would
security: instructions-only
---

1. Use the components and tokens the project already has. Add a new primitive only when none fits.
2. Start with native elements: `button`, `a`, `input` with a `label`, `dialog`. Do not rebuild them with `div`.
3. Show every state: loading, empty with the next step, error with what can be done, success.
4. Derive values during rendering. State is for what cannot be computed; an effect is for synchronising with something outside React.
5. Keep server data in the project's data library, not copied into component state.
6. Put state in the lowest component that needs it. Put what should survive a reload in the address.
7. Give lists stable keys from the data, not the index, when items can move.
8. Disable a button only with a visible reason, and prevent sending twice while a request runs.
9. Respect `prefers-reduced-motion`, and never show meaning by colour alone.
