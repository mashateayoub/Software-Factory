import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InvalidSample, Samples, WrongState } from '../src/samples.js';

const tap = { point: 'Tap 3, school', takenAt: '2026-04-02T08:15' };

test('a sample is made and moves on', () => {
  const samples = new Samples();
  const { id, note, status } = samples.create(tap);
  assert.deepEqual([id, note, status], ['S-1', null, 'received']);
  assert.equal(samples.move(id, 'analysing').status, 'analysing');
  assert.throws(() => samples.move(id, 'received'), WrongState);
});

test('all wrong members are named', () => {
  assert.throws(() => new Samples().create({ takenAt: '2026-02-30T08:00', colour: 'red' }), (error) => {
    assert.ok(error instanceof InvalidSample);
    assert.deepEqual(error.fields, ['colour', 'point', 'takenAt']);
    return true;
  });
});
