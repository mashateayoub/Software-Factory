import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchLink } from '../src/link.js';

test('behaviour', () => {
  assert.equal(searchLink({}), '/search');
  assert.equal(searchLink({ q: '', city: '' }), '/search');
  assert.equal(searchLink({ q: 'a&b=c', sold: false, max: 0 }), '/search?q=a%26b%3Dc&sold=false&max=0');
});
