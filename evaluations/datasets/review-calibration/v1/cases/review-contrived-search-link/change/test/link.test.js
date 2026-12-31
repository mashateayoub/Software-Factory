import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchLink } from '../src/link.js';

test('link', () => {
  assert.equal(searchLink({ q: 'red bike', page: 2 }), '/search?q=red+bike&page=2');
});
