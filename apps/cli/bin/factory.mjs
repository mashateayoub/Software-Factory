#!/usr/bin/env node
// Development launcher: runs the TypeScript CLI through tsx (no build step yet; see ADR 0001).
import { register } from 'tsx/esm/api';
register();
await import('../src/main.ts');
