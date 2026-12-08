import { z } from 'zod';

/**
 * JSON Schema for provider structured output. Strict-mode compatible (OpenAI structured outputs
 * require every property to be required and additionalProperties=false), so all contract fields
 * used for structured output are non-optional (nullable where needed).
 */
export function toProviderJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { target: 'draft-7', io: 'output' }) as Record<string, unknown>;
  delete json.$schema;
  return json;
}
