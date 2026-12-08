import { describe, expect, it } from 'vitest';
import { KnowledgeUpdateSchema, ProjectUpdateSchema } from '../src/index.js';

// Zod applies defaults inside .optional()/.partial(): an update schema built from defaulted fields would
// silently reset every field the caller did not send. Every PATCH schema must echo only what it was given.
describe('update (PATCH) schemas inject nothing', () => {
  it.each([
    ['ProjectUpdateSchema', ProjectUpdateSchema, { budget: { usd: 3 } }],
    ['ProjectUpdateSchema', ProjectUpdateSchema, { scheduling: { autoRun: true } }],
    ['KnowledgeUpdateSchema', KnowledgeUpdateSchema, { status: 'active' }],
    ['KnowledgeUpdateSchema', KnowledgeUpdateSchema, { title: 'renamed' }],
  ] as const)('%s keeps exactly %j', (_name, schema, input) => {
    expect(schema.parse(input)).toEqual(input);
  });
});
