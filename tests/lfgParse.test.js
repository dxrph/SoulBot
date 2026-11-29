const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRequest } = require('../src/lfgParse');

test('english need N still works', () => {
  const r = parseRequest('ranked oracle need 2, evenings EU', 'initiate', 'lfg');
  assert.equal(r.mode, 'ranked');
  assert.equal(r.rank, 'oracle');
  assert.equal(r.size, 2);
});

test('italian cerco N', () => {
  const r = parseRequest('cerco 2 ranked oracle, sere EU', null, 'lfg');
  assert.equal(r.mode, 'ranked');
  assert.equal(r.rank, 'oracle');
  assert.equal(r.size, 2);
});

test('italian mancano N', () => {
  const r = parseRequest('mancano 2 casual haze', 'seeker', 'lfg_casual');
  assert.equal(r.mode, 'casual');
  assert.equal(r.size, 3);
});

test('duo keyword', () => {
  assert.equal(parseRequest('casual duo chill', null, 'lfg').size, 2);
});

test('channel default ranked', () => {
  const r = parseRequest('cerco party', 'ritualist', 'lfg_ranked');
  assert.equal(r.mode, 'ranked');
  assert.equal(r.rank, 'ritualist');
  assert.equal(r.size, 2);
});

test('ranked capisce trio o need ma resta a 2', () => {
  const { parseRequest, capPartySize, defaultPartySize, sizeOptions } = require('../src/lfgParse');
  assert.equal(parseRequest('ranked trio', null, 'lfg').size, 2);
  assert.equal(capPartySize('ranked', 6), 2);
  assert.equal(defaultPartySize('ranked'), 2);
  assert.equal(defaultPartySize('casual'), 6);
  assert.deepEqual(Object.keys(sizeOptions('ranked')), ['2']);
  assert.ok(Object.keys(sizeOptions('casual')).includes('6'));
});

test('legacy ladder names still parse', () => {
  assert.equal(parseRequest('ranked alchemist need 2', null, 'lfg').rank, 'acolyte');
  assert.equal(parseRequest('cerco 2 ranked arcanist', null, 'lfg').rank, 'sentinel');
  assert.equal(parseRequest('ranked archon need 2, evenings EU', 'initiate', 'lfg').rank, 'mystic');
});
