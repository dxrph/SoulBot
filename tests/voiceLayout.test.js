const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType } = require('discord.js');
const { categories } = require('../src/template');
const {
  TEMP_PREFIX, AFK_NAME, GROUPS,
  desiredOrder, planPositions, applyVoiceLayout, parentIdsToLayout, voiceSiblings,
  nextRoomName, planBalance, needsUserLimit,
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

test('minimi e limiti dei gruppi: Ranked 4x2, Casual 3x6, Duo 3x2, Trio 3x3', () => {
  assert.deepEqual(GROUPS.map((g) => [g.prefix, g.limit, g.min]), [
    ['🏆 Ranked', 2, 4],
    ['🎲 Casual', 6, 3],
    ['👥 Duo', 2, 3],
    ['👥 Trio', 3, 3],
  ]);
});

test('le nuove Ranked si chiamano (2), anche se le esistenti si chiamano ancora (6)', () => {
  assert.equal(nextRoomName('🏆 Ranked', 2, ['🏆 Ranked 1 (6)', '🏆 Ranked 2 (6)']), '🏆 Ranked 3 (2)');
  assert.equal(nextRoomName('👥 Duo', 2, ['👥 Duo 1 (2)']), '👥 Duo 2 (2)');
  assert.equal(nextRoomName('👥 Trio', 3, ['👥 Trio 1 (3)']), '👥 Trio 2 (3)');
});

test('needsUserLimit corregge il limite senza toccare il nome', () => {
  const g = GROUPS[0];
  assert.equal(needsUserLimit({ userLimit: 6, name: '🏆 Ranked 1 (6)' }, g), true);
  assert.equal(needsUserLimit({ userLimit: 2, name: '🏆 Ranked 1 (6)' }, g), false);
});

const ranked = GROUPS[0];

test('sotto il minimo si creano stanze, mai si cancellano', () => {
  const rooms = [
    { id: 'r1', name: '🏆 Ranked 1 (6)', members: 0 },
    { id: 'r2', name: '🏆 Ranked 2 (6)', members: 0 },
  ];
  assert.deepEqual(planBalance(rooms, ranked), { create: 2, deleteIds: [] });
});

test('al minimo, tutte vuote: non si tocca niente', () => {
  const rooms = [1, 2, 3, 4].map((n) => ({ id: `r${n}`, name: `🏆 Ranked ${n} (2)`, members: 0 }));
  assert.deepEqual(planBalance(rooms, ranked), { create: 0, deleteIds: [] });
});

test('tutte piene: si crea una vuota in più', () => {
  const rooms = [1, 2, 3, 4].map((n) => ({ id: `r${n}`, name: `🏆 Ranked ${n} (2)`, members: 2 }));
  assert.deepEqual(planBalance(rooms, ranked), { create: 1, deleteIds: [] });
});

test('vuote extra sopra il minimo: si tolgono le più alte, mai sotto il min, mai quelle occupate', () => {
  const rooms = [
    { id: 'r1', name: '🏆 Ranked 1 (6)', members: 2 },
    { id: 'r2', name: '🏆 Ranked 2 (6)', members: 0 },
    { id: 'r3', name: '🏆 Ranked 3 (2)', members: 0 },
    { id: 'r4', name: '🏆 Ranked 4 (2)', members: 0 },
    { id: 'r5', name: '🏆 Ranked 5 (2)', members: 0 },
  ];
  // occupied 1, target max(4, 2) = 4, 5 rooms → delete 1, highest empty = r5
  assert.deepEqual(planBalance(rooms, ranked), { create: 0, deleteIds: ['r5'] });
});

test('le stanze occupate non finiscono mai tra quelle da cancellare', () => {
  const rooms = [
    { id: 'r1', name: '🏆 Ranked 1 (2)', members: 2 },
    { id: 'r2', name: '🏆 Ranked 2 (2)', members: 2 },
    { id: 'r3', name: '🏆 Ranked 3 (2)', members: 2 },
    { id: 'r4', name: '🏆 Ranked 4 (2)', members: 2 },
    { id: 'r5', name: '🏆 Ranked 5 (2)', members: 2 },
  ];
  // 5 occupied, target = max(4, 6) = 6, need to create 1, delete none
  assert.deepEqual(planBalance(rooms, ranked), { create: 1, deleteIds: [] });
});

test('ordine con le stanze extra: Ranked, Casual, Duo, Trio, AFK in fondo', () => {
  const rooms = [
    ch('create', '➕ Create Room', 0),
    ch('tmp', `${TEMP_PREFIX}Luca`, 1),
    ch('lobby', '🟢 Lobby', 2),
    ch('r1', '🏆 Ranked 1 (6)', 3),
    ch('r2', '🏆 Ranked 2 (6)', 4),
    ch('r3', '🏆 Ranked 3 (2)', 5),
    ch('r4', '🏆 Ranked 4 (2)', 6),
    ch('c1', '🎲 Casual 1 (6)', 7),
    ch('c2', '🎲 Casual 2 (6)', 8),
    ch('c3', '🎲 Casual 3 (6)', 9),
    ch('d1', '👥 Duo 1 (2)', 10),
    ch('d2', '👥 Duo 2 (2)', 11),
    ch('d3', '👥 Duo 3 (2)', 12),
    ch('t1', '👥 Trio 1 (3)', 13),
    ch('t2', '👥 Trio 2 (3)', 14),
    ch('t3', '👥 Trio 3 (3)', 15),
    ch('afk', AFK_NAME, 16),
  ];
  assert.deepEqual(namesByDesired(rooms, { hubId: 'create' }), rooms.map((c) => c.name));
});
