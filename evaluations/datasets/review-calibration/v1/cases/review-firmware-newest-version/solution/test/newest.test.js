import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newestFirmware } from '../src/newest.js';
import { releaseOf } from '../src/releases.js';

test('versions are compared as numbers', () => {
  assert.equal(newestFirmware([releaseOf('a', '1.9.0'), releaseOf('a', '1.10.0')], 'a'), '1.10.0');
});

test('withdrawn releases and other models are not offered', () => {
  const releases = [releaseOf('a', '1.0.0'), releaseOf('a', '2.0.0', true), releaseOf('b', '3.0.0')];
  assert.equal(newestFirmware(releases, 'a'), '1.0.0');
  assert.equal(newestFirmware(releases, 'c'), null);
});
