---
id: nestjs-module
name: NestJS module
description: Add or change a module in a NestJS application
version: 1
triggers:
  roles: ['backend-engineer', 'independent-reviewer']
  taskKinds: []
  paths: ['**/*.module.ts', '**/*.controller.ts', '**/*.service.ts']
inputs: The module it belongs to and the modules it needs
outputs: A module with thin controllers, tested services and explicit dependencies
tools: ['read-files', 'edit-files', 'run-commands']
validation:
  - Controllers contain no business rules
  - The service is tested without HTTP, and the route with HTTP
  - Nothing is exported that no other module uses
security: instructions-only
---

1. Look at a neighbouring module and copy its structure, naming and file layout.
2. Keep the controller thin: read the request, validate it with a DTO or schema, call one service method, return the result.
3. Put rules in the service. It knows nothing about requests, responses or headers.
4. Inject dependencies through the constructor. For an interface, use an injection token.
5. Export only what another module needs. Import the module, never a service file of another module.
6. Avoid `forwardRef`. Two modules that need each other usually hide a third one.
7. Use guards for permission, pipes for validation, interceptors for concerns across routes, exception filters for error format.
8. Read configuration in one place, checked at startup, not with `process.env` in services.
9. Test the service with plain objects for its dependencies, and the route with the testing module and real pipes and guards.
