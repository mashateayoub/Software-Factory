import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newestFirmware } from '../src/newest.js';
import { releaseOf } from '../src/releases.js';

test('newest', () => {
  assert.equal(newestFirmware([releaseOf('a', '1.0.0'), releaseOf('a', '1.2.0')], 'a'), '1.2.0');
});
