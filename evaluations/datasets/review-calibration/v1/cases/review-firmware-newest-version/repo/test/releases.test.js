import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releaseOf } from '../src/releases.js';

test('release', () => {
  assert.equal(releaseOf('a', '1.0.0').withdrawn, false);
});
