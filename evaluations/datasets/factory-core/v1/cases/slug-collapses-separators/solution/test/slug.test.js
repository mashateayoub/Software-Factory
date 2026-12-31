import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../src/slug.js';

test('joins words with a dash', () => {
  assert.equal(slugify('Release notes'), 'release-notes');
});

test('removes accents', () => {
  assert.equal(slugify('Crème brûlée'), 'creme-brulee');
});

test('collapses separators and trims them', () => {
  assert.equal(slugify('  Hello,  World! '), 'hello-world');
  assert.equal(slugify('!!!'), '');
});
