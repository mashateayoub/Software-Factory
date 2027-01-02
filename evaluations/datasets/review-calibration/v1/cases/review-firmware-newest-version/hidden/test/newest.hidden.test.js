import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newestFirmware } from '../src/newest.js';

const r = (version, withdrawn = false) => ({ model: 'a', version, withdrawn });

test('behaviour', () => {
  assert.equal(newestFirmware([r('1.9.0'), r('1.10.0'), r('2.0.0', true)], 'a'), '1.10.0');
  assert.equal(newestFirmware([r('1.0.0')], 'b'), null);
});
