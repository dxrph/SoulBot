const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType } = require('discord.js');
const { categories } = require('../src/template');
const {
  TEMP_PREFIX, AFK_NAME, GROUPS,
  desiredOrder, planPositions, applyVoiceLayout, parentIdsToLayout, voiceSiblings,
} = require('../src/voiceLayout');

const PARENT = 'battlefield';
const OTHER = 'studio';
const VOICE = ChannelType.GuildVoice;

let seq = 0;
function ch(id, name, rawPosition, parentId = PARENT) {
  return { id, name, rawPosition, parentId, type: VOICE };
}

function namesByDesired(rooms, opts) {
  const ids = desiredOrder(rooms, opts);
  const byId = Object.fromEntries(rooms.map((c) => [c.id, c.name]));
  return ids.map((id) => byId[id]);
}

const battlefield = () => [
  ch('create', '➕ Create Room', 0),
  ch('lobby', '🟢 Lobby', 1),
  ch('r1', '🏆 Ranked 1 (6)', 2),
  ch('r2', '🏆 Ranked 2 (6)', 3),
  ch('c1', '🎲 Casual 1 (6)', 4),
  ch('c2', '🎲 Casual 2 (6)', 5),
  ch('d1', '👥 Duo 1 (2)', 6),
  ch('t1', '👥 Trio 1 (3)', 7),
  ch('afk', AFK_NAME, 8),
];

test('nel template 🌙 AFK è l\'ultima stanza di THE BATTLEFIELD', () => {
  const cat = categories.find((c) => c.name === '⚔️ THE BATTLEFIELD');
  assert.ok(cat);
  assert.equal(cat.channels.at(-1).name, AFK_NAME);
  assert.equal(cat.channels.filter((c) => c.name === AFK_NAME).length, 1);
  assert.ok(cat.channels.some((c) => c.name === '➕ Create Room'));
});

test('i prefissi delle stanze temporanee non coincidono con le stanze fisse', () => {
  const cat = categories.find((c) => c.name === '⚔️ THE BATTLEFIELD');
  for (const c of cat.channels) {
    assert.equal(c.name.startsWith(TEMP_PREFIX), false, c.name);
    assert.notEqual(c.name, TEMP_PREFIX.trim());
  }
  assert.equal(GROUPS[0].prefix, '🏆 Ranked');
});

test('se tutto è già in ordine non si tocca niente', () => {
  const rooms = battlefield();
  const desired = desiredOrder(rooms, { hubId: 'create' });
  assert.deepEqual(desired, rooms.map((c) => c.id));
  assert.deepEqual(planPositions(rooms, desired), []);
});

test('una Ranked nuova nata sotto AFK torna dopo le altre Ranked; AFK resta ultima', () => {
  const rooms = [...battlefield(), ch('r3', '🏆 Ranked 3 (6)', 9)];
  assert.deepEqual(namesByDesired(rooms, { hubId: 'create' }), [
    '➕ Create Room',
    '🟢 Lobby',
    '🏆 Ranked 1 (6)',
    '🏆 Ranked 2 (6)',
    '🏆 Ranked 3 (6)',
    '🎲 Casual 1 (6)',
    '🎲 Casual 2 (6)',
    '👥 Duo 1 (2)',
    '👥 Trio 1 (3)',
    AFK_NAME,
  ]);
});

test('una stanza 🔊 nata sotto AFK va subito dopo ➕ Create Room', () => {
  const rooms = [...battlefield(), ch('tmp', `${TEMP_PREFIX}Onyzuka`, 9)];
  const names = namesByDesired(rooms, { hubId: 'create' });
  assert.deepEqual(names.slice(0, 3), ['➕ Create Room', `${TEMP_PREFIX}Onyzuka`, '🟢 Lobby']);
  assert.equal(names.at(-1), AFK_NAME);
  assert.equal(names.indexOf(`${TEMP_PREFIX}Onyzuka`), 1);
});

test('più stanze 🔊 restano in blocco dopo Create Room, in ordine già esistente', () => {
  const rooms = [
    ch('create', '➕ Create Room', 0),
    ch('tA', `${TEMP_PREFIX}Anna`, 1),
    ch('lobby', '🟢 Lobby', 2),
    ch('afk', AFK_NAME, 3),
    ch('tB', `${TEMP_PREFIX}Bruno`, 4),
  ];
  assert.deepEqual(namesByDesired(rooms, { hubId: 'create' }), [
    '➕ Create Room',
    `${TEMP_PREFIX}Anna`,
    `${TEMP_PREFIX}Bruno`,
    '🟢 Lobby',
    AFK_NAME,
  ]);
});

test('Ranked 3 sotto AFK e una 🔊 sotto AFK tornano ciascuna al proprio posto', () => {
  const rooms = [
    ...battlefield(),
    ch('tmp', `${TEMP_PREFIX}Luca`, 9),
    ch('r3', '🏆 Ranked 3 (6)', 10),
  ];
  assert.deepEqual(namesByDesired(rooms, { hubId: 'create' }), [
    '➕ Create Room',
    `${TEMP_PREFIX}Luca`,
    '🟢 Lobby',
    '🏆 Ranked 1 (6)',
    '🏆 Ranked 2 (6)',
    '🏆 Ranked 3 (6)',
    '🎲 Casual 1 (6)',
    '🎲 Casual 2 (6)',
    '👥 Duo 1 (2)',
    '👥 Trio 1 (3)',
    AFK_NAME,
  ]);
});

test('le Ranked extra si riordinano per numero nel loro gruppo', () => {
  const rooms = [
    ch('create', '➕ Create Room', 0),
    ch('r1', '🏆 Ranked 1 (6)', 1),
    ch('r3', '🏆 Ranked 3 (6)', 2),
    ch('c1', '🎲 Casual 1 (6)', 3),
    ch('afk', AFK_NAME, 4),
    ch('r2', '🏆 Ranked 2 (6)', 5),
  ];
  assert.deepEqual(namesByDesired(rooms, { hubId: 'create' }), [
    '➕ Create Room',
    '🏆 Ranked 1 (6)',
    '🏆 Ranked 2 (6)',
    '🏆 Ranked 3 (6)',
    '🎲 Casual 1 (6)',
    AFK_NAME,
  ]);
});

test('senza AFK le stanze del gruppo restano comunque insieme', () => {
  const rooms = [
    ch('r1', '🏆 Ranked 1 (6)', 0),
    ch('c1', '🎲 Casual 1 (6)', 1),
    ch('r2', '🏆 Ranked 2 (6)', 2),
  ];
  assert.deepEqual(namesByDesired(rooms), [
    '🏆 Ranked 1 (6)',
    '🏆 Ranked 2 (6)',
    '🎲 Casual 1 (6)',
  ]);
});

test('senza Create Room le 🔊 non vengono spostate in cima, AFK va comunque in fondo', () => {
  const rooms = [
    ch('lobby', '🟢 Lobby', 0),
    ch('afk', AFK_NAME, 1),
    ch('tmp', `${TEMP_PREFIX}Luca`, 2),
  ];
  assert.deepEqual(namesByDesired(rooms, {}), [
    '🟢 Lobby',
    `${TEMP_PREFIX}Luca`,
    AFK_NAME,
  ]);
});

test('planPositions propone un setPositions solo se l\'ordine cambia', () => {
  const rooms = [...battlefield(), ch('r3', '🏆 Ranked 3 (6)', 9)];
  const desired = desiredOrder(rooms, { hubId: 'create' });
  const moves = planPositions(rooms, desired);
  assert.ok(moves.length > 0);
  assert.equal(moves.at(-1).channel, 'afk');
  assert.equal(moves.find((m) => m.channel === 'r3').position, 4);
  assert.deepEqual(planPositions(rooms, rooms.map((c) => c.id)), []);
  assert.deepEqual(planPositions(rooms, ['missing']), []);
});

test('applyVoiceLayout chiama setPositions una volta e non tocca altre categorie', async () => {
  const rooms = [
    ...battlefield(),
    ch('r3', '🏆 Ranked 3 (6)', 9),
    ch('live', '🔴 Live Onyzuka', 0, OTHER),
  ];
  const cache = new Map(rooms.map((c) => [c.id, c]));
  const calls = [];
  const guild = {
    channels: {
      cache,
      setPositions: async (list) => { calls.push(list); },
    },
  };
  await applyVoiceLayout(guild, PARENT, { hubId: 'create' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].at(-1).channel, 'afk');
  assert.ok(calls[0].some((m) => m.channel === 'r3' && m.position === 4));
  assert.ok(!calls[0].some((m) => m.channel === 'live'));

  calls.length = 0;
  // already correct: no second patch
  const fixed = desiredOrder(voiceSiblings(cache.values(), PARENT), { hubId: 'create' })
    .map((id, rawPosition) => ({ ...cache.get(id), rawPosition }));
  guild.channels.cache = new Map(fixed.map((c) => [c.id, c]));
  await applyVoiceLayout(guild, PARENT, { hubId: 'create' });
  assert.deepEqual(calls, []);
});

test('parentIdsToLayout guarda solo le categorie con Create Room, gruppi o AFK', () => {
  const rooms = [
    ...battlefield(),
    ch('live', '🔴 Live Onyzuka', 0, OTHER),
  ];
  const ids = parentIdsToLayout(rooms, { id: 'create', parentId: PARENT });
  assert.deepEqual(ids, [PARENT]);
});
