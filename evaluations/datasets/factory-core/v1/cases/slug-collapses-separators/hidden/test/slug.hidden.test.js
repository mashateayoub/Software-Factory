import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../src/slug.js';

test('separator: runs become one dash', () => {
  assert.equal(slugify('Hello,  World'), 'hello-world');
  assert.equal(slugify('a -- b __ c'), 'a-b-c');
});
test('separator: none at either end', () => {
  for (const title of [' lead', 'trail ', '--both--', '(1) First!']) assert.match(slugify(title), /^[a-z0-9]+(-[a-z0-9]+)*$/);
});
test('empty: nothing usable in the title', () => {
  for (const title of ['', '   ', '!!!', '--']) assert.equal(slugify(title), '');
});
test('keeps digits and accents working', () => {
  assert.equal(slugify('Été 2026'), 'ete-2026');
});
