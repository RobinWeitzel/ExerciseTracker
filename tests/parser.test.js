import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuick } from '../js/parser.js';

const brief = (r) => r.sets.map((s) => `${s.type[0]}:${s.weight}x${s.reps}@${s.rpe}`).join(' ');

test('whiteboard example: top set then back-off sets with one RPE each', () => {
  const r = parseQuick('100 1x3@7, 90 4x5@7,7,8,8');
  assert.deepEqual(r.errors, []);
  assert.equal(brief(r), 'w:100x3@7 w:90x5@7 w:90x5@7 w:90x5@8 w:90x5@8');
});

test('single RPE applies to all sets; weight carries over', () => {
  const r = parseQuick('4x5@8', { lastWeight: 60 });
  assert.equal(brief(r), 'w:60x5@8 w:60x5@8 w:60x5@8 w:60x5@8');
});

test('a number after the RPE list is the next weight when SETSxREPS follows', () => {
  const r = parseQuick('4x5@8, 60 3x10');
  assert.deepEqual(r.errors, []);
  assert.equal(brief(r), 'w:nullx5@8 w:nullx5@8 w:nullx5@8 w:nullx5@8 w:60x10@null w:60x10@null w:60x10@null');
});

test('units, spaces, ×, RPE keyword and separators', () => {
  const r = parseQuick('60 kg 3 × 10 rpe 8; 50 2x12');
  assert.deepEqual(r.errors, []);
  assert.equal(r.unit, 'kg');
  assert.equal(brief(r), 'w:60x10@8 w:60x10@8 w:60x10@8 w:50x12@null w:50x12@null');
});

test('weight with unit after the sets', () => {
  const r = parseQuick('3x5 225lb @9');
  assert.equal(r.unit, 'lb');
  assert.equal(brief(r), 'w:225x5@9 w:225x5@9 w:225x5@9');
});

test('type prefixes and bodyweight', () => {
  const r = parseQuick('w 40 2x5, t: 100 1x3@8, b 90 2x5@7, bw 1x8');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.sets.map((s) => s.type), ['warmup', 'warmup', 'top', 'backoff', 'backoff', 'working']);
  assert.equal(r.sets.at(-1).weight, 0);
});

test('decimal RPE and decimal weights', () => {
  const r = parseQuick('62.5 2x5@7.5,8');
  assert.equal(brief(r), 'w:62.5x5@7.5 w:62.5x5@8');
});

test('mismatched RPE count is an error, not a guess', () => {
  const r = parseQuick('4x5@7,8');
  assert.equal(r.sets.length, 0);
  assert.match(r.errors[0], /4 sets but 2 RPE/);
});

test('weight x reps written without a set count is caught', () => {
  const r = parseQuick('100x5');
  assert.equal(r.sets.length, 0);
  assert.match(r.errors[0], /100 sets/);
});

test('garbage and out-of-range RPE are reported', () => {
  assert.match(parseQuick('3x5 hello').errors[0], /hello/);
  assert.match(parseQuick('3x5@12').errors[0], /outside 1–10/);
});

test('target RPE with ">"', () => {
  const r = parseQuick('100 1x3@8>7, 90 4x5@7>7,7,8,8');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.sets.map((s) => [s.targetRpe, s.rpe]), [[8, 7], [7, 7], [7, 7], [7, 8], [7, 8]]);
});

test('target only, and per-set targets', () => {
  assert.deepEqual(parseQuick('3x5@8>').sets.map((s) => [s.targetRpe, s.rpe]), [[8, null], [8, null], [8, null]]);
  assert.deepEqual(parseQuick('2x5@7,8>7.5,9').sets.map((s) => [s.targetRpe, s.rpe]), [[7, 7.5], [8, 9]]);
  assert.match(parseQuick('3x5@7,8>8').errors[0], /target RPE/);
});
