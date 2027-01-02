import { describe, expect, it } from 'vitest';
import { PROMPT_TEMPLATES, SHIPPED_CHECKSUMS, promptChecksum } from '../src/index.js';

describe('the texts that shipped', () => {
  it('list the checksum of every template as it is now', () => {
    for (const t of PROMPT_TEMPLATES)
      expect(SHIPPED_CHECKSUMS[t.id], `add the checksum of ${t.id} to shipped-prompts.ts`).toContain(
        promptChecksum(t.content),
      );
  });
});
