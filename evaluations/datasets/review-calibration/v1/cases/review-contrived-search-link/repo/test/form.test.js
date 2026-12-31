import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filtersOf } from '../src/form.js';

test('filters', () => {
  assert.deepEqual(filtersOf([{ name: 'q', value: 'a' }]), { q: 'a' });
});
