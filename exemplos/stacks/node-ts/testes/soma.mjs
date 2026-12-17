import { test } from 'node:test';
import assert from 'node:assert/strict';
import { soma } from '../src/soma.mjs';

test('soma de dois números', () => {
  assert.equal(soma(2, 3), 5);
});
