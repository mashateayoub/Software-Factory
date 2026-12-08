// Per-worker setup: load .env and use the isolated test schema (see test-database.ts).
import { useTestDatabase } from './test-database.js';

useTestDatabase();
