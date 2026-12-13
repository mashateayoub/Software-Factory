import { createHash } from 'node:crypto';
import type { SourceMaterial } from '@factory/contracts';
import { redactSecrets } from '@factory/provider-sdk';

/**
 * Text a person handed in, stored with its origin and checksum. Credentials are removed first, because
 * it goes to providers and stays in the database. The checksum is of the text as stored.
 */
export function toMaterials(
  documents: ReadonlyArray<{ title: string; content: string; origin?: string }>,
): SourceMaterial[] {
  return documents.map((d, i) => {
    const content = redactSecrets(d.content);
    return {
      id: `S${i + 1}`,
      title: d.title,
      origin: d.origin ?? 'supplied by a person',
      sha256: createHash('sha256').update(content).digest('hex'),
      content,
    };
  });
}
