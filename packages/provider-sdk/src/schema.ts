import { z } from 'zod';

/**
 * JSON Schema for provider structured output. Strict-mode compatible (OpenAI structured outputs
 * require every property to be required and additionalProperties=false), so all contract fields
 * used for structured output are non-optional (nullable where needed).
 */
export function toProviderJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { target: 'draft-7', io: 'output' }) as Record<string, unknown>;
  delete json.$schema;
  return forStrictMode(json) as Record<string, unknown>;
}

/**
 * Defaults exist so that older stored output can still be read. A provider has to give every field, and
 * strict structured output refuses the keyword. A property that is itself called "default" stays.
 */
function forStrictMode(node: unknown, names = false): unknown {
  if (Array.isArray(node)) return node.map((n) => forStrictMode(n));
  if (!node || typeof node !== 'object') return node;
  return Object.fromEntries(
    Object.entries(node)
      .filter(([k]) => names || k !== 'default')
      // Strict mode knows anyOf, not oneOf. Our alternatives differ in a literal, so both mean the same.
      .map(([k, v]) => [
        !names && k === 'oneOf' ? 'anyOf' : k,
        forStrictMode(v, !names && k === 'properties'),
      ]),
  );
}
