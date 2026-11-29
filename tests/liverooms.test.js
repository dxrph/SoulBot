const test = require('node:test');
const assert = require('node:assert/strict');
const { PermissionsBitField, PermissionFlagsBits: V, ChannelType } = require('discord.js');
const { roles, categories, settings } = require('../src/template');
const { categoryOw, channelOw } = require('../src/setup');
const { panels, studioPanel, roomPanel, PANEL_TITLE, ROOM_TITLE } = require('../src/features/livestudio');
const features = require('../src/features');
const {
  guestRoleName, findGuestRoleId, orphanGuestRoles, isRoomLocked, formatRoomStatus,
  sanitizeRoomName, fallbackName, parseLimit, roomChannelName, isLiveRoom, canCreateRoom, ownerOf, roomOverwrites,
} = require('../src/liveRooms');

const studio = categories.find((c) => c.studio);
const chan = (name) => studio.channels.find((c) => c.name === name);

// fake ids for the template roles + @everyone
const R = Object.fromEntries(roles.map((r, i) => [r.key, { id: `r_${r.key}`, idx: i }]));
const guild = { roles: { everyone: { id: 'everyone' } } };
const owOf = (list, id) => {
  const o = list.find((x) => x.id === id);
  return { allow: new PermissionsBitField(o?.allow ?? 0n), deny: new PermissionsBitField(o?.deny ?? 0n) };
};

test('template: ruolo Streamer senza permessi e categoria studio additiva', () => {
  const role = roles.find((r) => r.key === 'streamer');
  assert.equal(role.name, 'Streamer');
  assert.equal(role.perms, undefined);
  assert.equal(role.admin, undefined);
  assert.equal(role.group, undefined, 'non si prende da solo dal pannello ruoli');
  assert.equal(new Set(roles.map((r) => r.key)).size, roles.length);
  assert.equal(new Set(roles.map((r) => r.name)).size, roles.length);
  assert.equal(studio.name, '🎙️ STUDIO LIVE');
  assert.equal(categories.filter((c) => c.studio).length, 1);
  assert.equal(studio.vis, 'member');
  assert.deepEqual(studio.channels.map((c) => c.name), ['🎛️┃crea-stanza-live', '🔴 Live Onyzuka', '🎧 Sala Streamer']);
});

test('template: i nomi dei canali esistenti non sono cambiati', () => {
  const names = categories.flatMap((c) => c.channels.map((x) => x.name));
  for (const n of ['📺 Guardiamo la Live', '➕ Create Room', '🟢 Lobby', '🏆 Ranked 1 (6)', '🛠️ Staff Voice', '🔴┃live-ora', '🎯┃sfida-del-giorno']) {
    assert.ok(names.includes(n), n);
  }
  assert.equal(new Set(names).size, names.length, 'nessun nome duplicato');
  assert.ok(categories.some((c) => c.name === '🔴 ONYZUK4 LIVE'));
  assert.ok(categories.some((c) => c.name === '⚔️ THE BATTLEFIELD'));
});

test('le stanze fisse non iniziano col prefisso delle stanze temporanee', () => {
  for (const c of studio.channels) assert.equal(c.name.startsWith(settings.liveRooms.prefix), false, c.name);
  assert.notEqual(settings.liveRooms.prefix, '🔊 '); // il prefisso di ➕ Create Room
});

test('🔴 Live Onyzuka: tutti la vedono, entra solo lo staff', () => {
  const ow = channelOw(guild, R, studio, chan('🔴 Live Onyzuka'));
  assert.ok(owOf(ow, 'everyone').deny.has(V.Connect));
  assert.ok(owOf(ow, R.player.id).deny.has(V.Connect));
  assert.ok(owOf(ow, R.player.id).allow.has(V.ViewChannel), 'visibile ai membri');
  for (const s of [R.owner, R.admin, R.mod]) assert.ok(owOf(ow, s.id).allow.has(V.Connect), s.id);
  assert.equal(owOf(ow, R.streamer.id).allow.has(V.Connect), false, 'lo Streamer da solo non entra da Onyzuka');
  assert.equal(owOf(ow, R.streamer.id).allow.has(V.ViewChannel) && owOf(ow, R.streamer.id).deny.has(V.Connect), false);
});

test('🎧 Sala Streamer: nascosta ai membri, entra Streamer e staff', () => {
  const ow = channelOw(guild, R, studio, chan('🎧 Sala Streamer'));
  assert.ok(owOf(ow, 'everyone').deny.has(V.ViewChannel));
  assert.ok(owOf(ow, R.player.id).deny.has(V.ViewChannel));
  assert.equal(owOf(ow, R.player.id).allow.has(V.ViewChannel), false);
  assert.ok(owOf(ow, R.streamer.id).allow.has(V.ViewChannel));
  assert.ok(owOf(ow, R.streamer.id).allow.has(V.Connect));
  assert.ok(owOf(ow, R.mod.id).allow.has(V.Connect));
});

test('🎛️┃crea-stanza-live: solo Streamer e staff la vedono, nessuno scrive', () => {
  const ow = channelOw(guild, R, studio, chan('🎛️┃crea-stanza-live'));
  assert.ok(owOf(ow, R.player.id).deny.has(V.ViewChannel));
  assert.ok(owOf(ow, R.streamer.id).allow.has(V.ViewChannel));
  assert.ok(owOf(ow, R.streamer.id).deny.has(V.SendMessages) === false);
  assert.ok(owOf(ow, R.player.id).deny.has(V.SendMessages));
  assert.ok(owOf(ow, 'everyone').deny.has(V.SendMessages));
  assert.ok(owOf(ow, R.owner.id).allow.has(V.SendMessages));
  assert.equal(chan('🎛️┃crea-stanza-live').special, 'livepanel');
});

test('i canali non toccati non cambiano permessi (flag nuovi solo sui nuovi)', () => {
  const battle = categories.find((c) => c.name === '⚔️ THE BATTLEFIELD');
  const ow = channelOw(guild, R, battle, battle.channels[0]);
  assert.equal(owOf(ow, R.streamer.id).allow.bitfield, 0n);
  assert.equal(owOf(ow, 'everyone').deny.has(V.Connect), false);
});

test('sanitizeRoomName: pulisce menzioni, link, simboli e lunghezza', () => {
  assert.equal(sanitizeRoomName('  Ranked   con   Luca  '), 'Ranked con Luca');
  assert.equal(sanitizeRoomName('<@123456> ciao <#99>'), 'ciao');
  assert.equal(sanitizeRoomName('entra discord.gg/abc123 ora'), 'entra ora');
  assert.equal(sanitizeRoomName('vedi https://spam.it/x'), 'vedi');
  assert.equal(sanitizeRoomName('@everyone **bold** `x`'), 'everyone bold x');
  assert.equal(sanitizeRoomName('a\u0000b\u200Bc\nd'), 'a b c d');
  assert.equal(sanitizeRoomName('x'.repeat(100), 40).length, 40);
  assert.equal([...sanitizeRoomName('🔥'.repeat(60), 40)].length, 40);
  assert.equal(sanitizeRoomName('   '), '');
  assert.equal(sanitizeRoomName(null), '');
  assert.equal(sanitizeRoomName('<@1>'), '');
});

test('fallbackName e roomChannelName', () => {
  assert.equal(fallbackName('Luca'), 'Stanza di Luca');
  assert.equal(fallbackName('<@1>'), 'Stanza di');
  assert.ok(roomChannelName('🎥 ', 'x'.repeat(200)).length <= 100);
  assert.equal(roomChannelName('🎥 ', 'Ranked'), '🎥 Ranked');
});

test('parseLimit', () => {
  assert.equal(parseLimit(''), 0);
  assert.equal(parseLimit('  '), 0);
  assert.equal(parseLimit(undefined), 0);
  assert.equal(parseLimit('5'), 5);
  assert.equal(parseLimit('99'), 99);
  assert.equal(parseLimit('0'), 0);
  assert.equal(parseLimit('-1'), null);
  assert.equal(parseLimit('abc'), null);
  assert.equal(parseLimit('1.5'), null);
  assert.equal(parseLimit('100'), null);
});

test('canCreateRoom: solo Streamer, staff o admin', () => {
  assert.equal(canCreateRoom({ hasStreamerRole: true }), true);
  assert.equal(canCreateRoom({ isStaff: true }), true);
  assert.equal(canCreateRoom({ isAdmin: true }), true);
  assert.equal(canCreateRoom({}), false);
  assert.equal(canCreateRoom({ hasStreamerRole: false, isStaff: false, isAdmin: false }), false);
});

test('isLiveRoom: solo vocali con prefisso dentro la categoria studio', () => {
  const cat = { id: 'c1' };
  const mk = (over) => ({ type: ChannelType.GuildVoice, parentId: 'c1', name: '🎥 Ranked', ...over });
  assert.equal(isLiveRoom(mk({}), cat, '🎥 '), true);
  assert.equal(isLiveRoom(mk({ name: '🔴 Live Onyzuka' }), cat, '🎥 '), false);
  assert.equal(isLiveRoom(mk({ name: '🎧 Sala Streamer' }), cat, '🎥 '), false);
  assert.equal(isLiveRoom(mk({ parentId: 'other' }), cat, '🎥 '), false);
  assert.equal(isLiveRoom(mk({ type: ChannelType.GuildText }), cat, '🎥 '), false);
  assert.equal(isLiveRoom(mk({}), null, '🎥 '), false);
  assert.equal(isLiveRoom(null, cat, '🎥 '), false);
});

test('roomOverwrites: nasce chiusa, il proprietario ha il controllo, lo staff entra', () => {
  const parent = categoryOw(guild, R, studio);
  const ow = roomOverwrites({
    parentOverwrites: parent, everyoneId: 'everyone', playerId: R.player.id, ownerId: 'u1',
  });
  assert.ok(owOf(ow, 'everyone').deny.has(V.Connect));
  assert.ok(owOf(ow, R.player.id).deny.has(V.Connect));
  assert.ok(owOf(ow, R.player.id).allow.has(V.ViewChannel), 'visibile ai membri');
  assert.ok(owOf(ow, R.mod.id).allow.has(V.Connect));
  assert.equal(owOf(ow, R.streamer.id).allow.has(V.Connect), false, 'un altro Streamer non entra');
  const me = owOf(ow, 'u1');
  for (const p of [V.ManageChannels, V.MoveMembers, V.MuteMembers, V.Connect, V.ViewChannel]) assert.ok(me.allow.has(p));
  assert.equal(me.allow.has(V.Administrator), false);
  assert.equal(me.allow.has(V.ManageRoles), false);
  assert.equal(new Set(ow.map((o) => o.id)).size, ow.length, 'un solo overwrite per id');
});

test('ownerOf legge il proprietario dai permessi della stanza', () => {
  const ow = roomOverwrites({
    parentOverwrites: [], everyoneId: 'everyone', playerId: 'p', ownerId: 'u1',
  }).map((o) => ({ ...o, type: o.id === 'u1' ? 1 : 0, allow: new PermissionsBitField(o.allow) }));
  assert.equal(ownerOf(ow), 'u1');
  assert.equal(ownerOf([]), null);
  assert.equal(ownerOf([{ id: 'r', type: 0, allow: new PermissionsBitField(V.ManageChannels) }]), null, 'i ruoli non contano');
  assert.equal(ownerOf([{ id: 'u2', type: 1, allow: new PermissionsBitField(V.Connect) }]), null, 'un invitato non è proprietario');
});

test('pannelli: palette, pulsanti e limiti Discord', () => {
  const p = studioPanel();
  assert.equal(p.embeds[0].data.title, PANEL_TITLE);
  assert.equal(p.embeds[0].data.color, 0x7C4DFF);
  assert.equal(p.components[0].components[0].data.custom_id, 'lstudio:create');
  assert.ok(p.embeds[0].data.description.length < 4096);
  const fields = p.embeds[0].data.fields;
  assert.ok(fields.length >= 3 && fields.length <= 25);
  assert.ok(fields.every((f) => f.name.length <= 256 && f.value.length <= 1024));
  const text = JSON.stringify(p);
  assert.ok(text.includes('Crea'));
  assert.ok(text.includes('Entra'));
  assert.ok(text.includes('Invita'));
  assert.equal(text.includes('**5.**'), false, 'niente muro di 5 passi');
  const r = roomPanel({ owner: { id: '42' } });
  assert.equal(r.embeds[0].data.title, ROOM_TITLE);
  assert.equal(r.embeds[0].data.color, 0x7C4DFF, 'chiusa = viola');
  const ids = r.components.flatMap((row) => row.components.map((b) => b.data.custom_id));
  const rows = r.components.map((row) => row.components.map((b) => b.data.custom_id));
  assert.deepEqual(rows, [
    ['lstudio:grant', 'lstudio:revoke', 'lstudio:kick'],
    ['lstudio:rename', 'lstudio:lock', 'lstudio:limit'],
  ]);
  assert.ok(rows.every((row) => row.length <= 5));
  assert.ok(ids.every((id) => id.length <= 100));
  assert.deepEqual(r.allowedMentions, { users: ['42'] });
  const open = roomPanel({ owner: { id: '42' }, guestRole: { id: '777' }, locked: false, limit: 6, guests: 3 });
  assert.equal(open.embeds[0].data.color, 0x4FC3F7, 'aperta = azzurro');
  assert.ok(JSON.stringify(open).includes('<@&777>'));
});

test('formatRoomStatus e isRoomLocked: stato chiaro per il pannello', () => {
  assert.deepEqual(formatRoomStatus({
    ownerId: '42', locked: true, limit: 0, guests: 0, guestRoleId: '777',
  }), {
    owner: '<@42>',
    state: '🔒 Chiusa',
    limit: 'Nessuno',
    guests: '0 con accesso · <@&777>',
  });
  assert.deepEqual(formatRoomStatus({
    ownerId: '42', locked: false, limit: 6, guests: 3, guestRoleId: '777',
  }), {
    owner: '<@42>',
    state: '🔓 Aperta',
    limit: '6',
    guests: '3 con accesso · <@&777>',
  });
  assert.equal(formatRoomStatus({ ownerId: '1', locked: true, guests: 2 }).guests, '2 con accesso');

  const closed = roomPanel({ owner: { id: '42' }, guestRole: { id: '777' }, locked: true, limit: 0, guests: 0 });
  const open = roomPanel({ owner: { id: '42' }, guestRole: { id: '777' }, locked: false, limit: 6, guests: 3 });
  const names = (p) => Object.fromEntries(p.embeds[0].data.fields.map((f) => [f.name, f.value]));
  const c = names(closed);
  assert.equal(c['👑 Proprietario'], '<@42>');
  assert.equal(c['📡 Stato'], '🔒 Chiusa');
  assert.equal(c['👥 Limite'], 'Nessuno');
  assert.equal(c['🎟️ Ospiti'], '0 con accesso · <@&777>');
  const o = names(open);
  assert.equal(o['📡 Stato'], '🔓 Aperta');
  assert.equal(o['👥 Limite'], '6');
  assert.equal(o['🎟️ Ospiti'], '3 con accesso · <@&777>');
  const lockBtn = (p) => p.components[1].components.find((b) => b.data.custom_id === 'lstudio:lock');
  assert.equal(lockBtn(closed).data.label, 'Apri');
  assert.equal(lockBtn(closed).data.emoji.name, '🔓');
  assert.equal(lockBtn(open).data.label, 'Chiudi');
  assert.equal(lockBtn(open).data.emoji.name, '🔒');
});

test('isRoomLocked legge il Connect di everyone e Egoisti', () => {
  const deny = new PermissionsBitField(V.Connect);
  const cache = new Map([
    ['everyone', { id: 'everyone', deny }],
    ['p', { id: 'p', deny: new PermissionsBitField(0n) }],
  ]);
  assert.equal(isRoomLocked({ cache }, 'everyone', 'p'), true);
  cache.set('everyone', { id: 'everyone', deny: new PermissionsBitField(0n) });
  assert.equal(isRoomLocked({ cache }, 'everyone', 'p'), false);
  cache.set('p', { id: 'p', deny });
  assert.equal(isRoomLocked({ cache }, 'everyone', 'p'), true);
  assert.equal(isRoomLocked({ cache: new Map() }, 'everyone', 'p'), false);
});

test('feature registrata, pannello agganciato a un canale speciale del template', () => {
  assert.ok(features.features.some((f) => f.name === 'livestudio'));
  assert.ok(typeof features.panels.livepanel === 'function');
  assert.ok(typeof panels.livepanel === 'function');
  assert.ok(categories.flatMap((c) => c.channels).some((c) => c.special === 'livepanel'));
});

test('impostazioni: tutto nei limiti Discord', () => {
  const s = settings.liveRooms;
  assert.ok(s.maxNameLength + [...s.prefix].length <= 100);
  assert.ok(s.maxRooms >= 1 && s.maxRooms <= 40);
  assert.ok(s.graceSeconds >= 5);
  assert.ok(s.neverJoinedSeconds > s.graceSeconds);
});

// ---- lifecycle with a fake client and fake timers ---------------------------------------------
const livestudio = require('../src/features/livestudio');

function fakeServer() {
  const category = { id: 'cat', type: ChannelType.GuildCategory, name: studio.name };
  const deleted = [];
  const deletedRoles = [];
  const mkRoom = (id, name, members = 0, guestRoleId = null) => ({
    id, name, type: ChannelType.GuildVoice, parentId: 'cat', members: { size: members },
    permissionOverwrites: { cache: new Map(guestRoleId ? [[guestRoleId, { id: guestRoleId, type: 0 }]] : []) },
    delete: async () => { deleted.push(id); guild2.channels.cache.delete(id); },
  });
  const cache = new Map();
  const guild2 = {
    id: 'g',
    members: { me: null },
    roles: {
      cache: new Map(),
      fetch: async () => {},
      delete: async (id) => { deletedRoles.push(id); guild2.roles.cache.delete(id); },
    },
    channels: { cache: Object.assign(cache, { find: (f) => [...cache.values()].find(f), filter: (f) => new Map([...cache].filter(([, v]) => f(v))) }) } };
  cache.set('cat', category);
  return {
    guild2, deleted, deletedRoles, mkRoom, cache,
  };
}

test('una stanza che resta vuota si chiude dopo la tolleranza, se rientri no', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { guild2, deleted, mkRoom, cache } = fakeServer();
  let handler;
  livestudio.init({ on: (ev, fn) => { if (ev === 'voiceStateUpdate') handler = fn; } });
  const room = mkRoom('r1', '🎥 Ranked', 0);
  cache.set('r1', room);

  // someone leaves and the room is empty -> closes after graceSeconds
  handler({ channelId: 'r1', channel: room }, { channelId: null, channel: null, guild: guild2 });
  t.mock.timers.tick(settings.liveRooms.graceSeconds * 1000 - 1);
  assert.deepEqual(deleted, []);
  t.mock.timers.tick(2);
  await Promise.resolve();
  assert.deepEqual(deleted, ['r1']);

  // leaves, comes back before the grace is over -> stays
  const room2 = mkRoom('r2', '🎥 Duo', 0);
  cache.set('r2', room2);
  handler({ channelId: 'r2', channel: room2 }, { channelId: null, channel: null, guild: guild2 });
  room2.members.size = 1;
  handler({ channelId: null, channel: null }, { channelId: 'r2', channel: room2, guild: guild2 });
  t.mock.timers.tick(settings.liveRooms.graceSeconds * 1000 * 2);
  await Promise.resolve();
  assert.deepEqual(deleted, ['r1']);

  // leaves but somebody else is still inside -> not even scheduled
  const room3 = mkRoom('r3', '🎥 Trio', 2);
  cache.set('r3', room3);
  handler({ channelId: 'r3', channel: room3 }, { channelId: null, channel: null, guild: guild2 });
  t.mock.timers.tick(settings.liveRooms.graceSeconds * 1000 * 2);
  await Promise.resolve();
  assert.deepEqual(deleted, ['r1']);

  // fixed rooms are never touched, even when empty
  const fixed = mkRoom('f1', '🔴 Live Onyzuka', 0);
  cache.set('f1', fixed);
  handler({ channelId: 'f1', channel: fixed }, { channelId: null, channel: null, guild: guild2 });
  t.mock.timers.tick(settings.liveRooms.graceSeconds * 1000 * 2);
  await Promise.resolve();
  assert.deepEqual(deleted, ['r1']);
});

test('all\'avvio cancella solo le stanze temporanee vuote', async () => {
  const { guild2, deleted, mkRoom, cache } = fakeServer();
  cache.set('a', mkRoom('a', '🎥 Vuota', 0));
  cache.set('b', mkRoom('b', '🎥 Piena', 3));
  cache.set('c', mkRoom('c', '🔴 Live Onyzuka', 0));
  cache.set('d', mkRoom('d', '🎧 Sala Streamer', 0));
  cache.set('e', { ...mkRoom('e', '🎥 Altrove', 0), parentId: 'other' });
  await livestudio.onReady({ guilds: { cache: new Map([['g', guild2]]) } });
  assert.deepEqual(deleted, ['a']);
});

// ---- guest roles ------------------------------------------------------------------------------
const P = settings.liveRooms.rolePrefix;
const mkRole = (id, name, over = {}) => ({
  id, name, managed: false, hoist: false, permissionsBitfield: 0n, position: 5, createdTimestamp: 0, ...over,
});

test('ruolo ospite: nome, prefisso e impostazioni sicure', () => {
  assert.equal(P, 'Ospite · ');
  assert.equal(guestRoleName(P, 'Ranked'), 'Ospite · Ranked');
  assert.ok(guestRoleName(P, 'x'.repeat(300)).length <= 100);
  assert.ok(!roles.some((r) => r.name.startsWith(P)), 'nessun ruolo del template inizia col prefisso');
  assert.ok(settings.liveRooms.maxServerRoles < 250);
  assert.ok(settings.liveRooms.roleMinAgeSeconds >= 60);
});

test('roomOverwrites: il ruolo ospite entra, vede e parla, niente di più', () => {
  const ow = roomOverwrites({
    parentOverwrites: categoryOw(guild, R, studio), everyoneId: 'everyone', playerId: R.player.id, ownerId: 'u1', guestRoleId: 'guest1',
  });
  const g = owOf(ow, 'guest1');
  for (const p of [V.ViewChannel, V.Connect, V.Speak]) assert.ok(g.allow.has(p));
  for (const p of [V.ManageChannels, V.MoveMembers, V.MuteMembers, V.ManageRoles, V.Administrator]) assert.equal(g.allow.has(p), false);
  assert.ok(owOf(ow, 'everyone').deny.has(V.Connect), 'la stanza resta chiusa a tutti gli altri');
  const noRole = roomOverwrites({
    parentOverwrites: [], everyoneId: 'everyone', playerId: 'p', ownerId: 'u1',
  });
  assert.equal(noRole.some((o) => o.id === 'guest1'), false);
});

test('findGuestRoleId: lega la stanza al suo ruolo solo se ha il prefisso', () => {
  const byId = new Map([
    ['everyone', mkRole('everyone', '@everyone')],
    ['p', mkRole('p', 'Egoisti')],
    ['g1', mkRole('g1', 'Ospite · Ranked')],
    ['bot', mkRole('bot', 'Ospite · finto', { managed: true })],
  ]);
  const get = (id) => byId.get(id);
  const ow = (...ids) => ids.map((id) => ({ id, type: 0 }));
  assert.equal(findGuestRoleId(ow('everyone', 'p', 'g1'), get, P), 'g1');
  assert.equal(findGuestRoleId(ow('everyone', 'p'), get, P), null);
  assert.equal(findGuestRoleId(ow('bot'), get, P), null, 'ruoli gestiti ignorati');
  assert.equal(findGuestRoleId([{ id: 'g1', type: 1 }], get, P), null, 'un overwrite utente non conta');
  assert.equal(findGuestRoleId(ow('ghost'), get, P), null);
});

test('orphanGuestRoles: cancella solo ruoli ospite orfani, vuoti, non hoisted, sotto il bot e non nuovi', () => {
  const now = 10_000_000;
  const opt = {
    prefix: P, botPosition: 20, now, minAgeMs: 120_000,
  };
  const list = [
    mkRole('orfano', 'Ospite · Vecchia'),
    mkRole('inuso', 'Ospite · Attiva'),
    mkRole('nuovo', 'Ospite · Appena', { createdTimestamp: now - 1000 }),
    mkRole('staff', 'Shinigami'),
    mkRole('conperm', 'Ospite · Admin', { permissionsBitfield: V.Administrator }),
    mkRole('hoisted', 'Ospite · Hoist', { hoist: true }),
    mkRole('sopra', 'Ospite · Alto', { position: 30 }),
    mkRole('gestito', 'Ospite · Bot', { managed: true }),
    mkRole('simile', 'Ospite Senza Punto'),
    mkRole('rank', 'Eternus'),
  ];
  assert.deepEqual(orphanGuestRoles(list, new Set(['inuso']), opt), ['orfano']);
  assert.deepEqual(orphanGuestRoles(list, new Set(['inuso', 'orfano']), opt), []);
  assert.deepEqual(orphanGuestRoles([], new Set(), opt), []);
});

test('cancellando la stanza si cancella anche il suo ruolo ospite (e solo quello)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const {
    guild2, deleted, deletedRoles, mkRoom, cache,
  } = fakeServer();
  guild2.roles.cache.set('g1', mkRole('g1', 'Ospite · Ranked'));
  guild2.roles.cache.set('keep', mkRole('keep', 'Streamer'));
  let handler;
  livestudio.init({ on: (ev, fn) => { if (ev === 'voiceStateUpdate') handler = fn; } });
  const room = mkRoom('r1', '🎥 Ranked', 0, 'g1');
  cache.set('r1', room);
  handler({ channelId: 'r1', channel: room }, { channelId: null, channel: null, guild: guild2 });
  t.mock.timers.tick(settings.liveRooms.graceSeconds * 1000 + 1);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(deleted, ['r1']);
  assert.deepEqual(deletedRoles, ['g1']);
  assert.ok(guild2.roles.cache.has('keep'));
});

test('all\'avvio: stanze vuote col loro ruolo, ruoli orfani; i ruoli non temporanei restano', async () => {
  const {
    guild2, deleted, deletedRoles, mkRoom, cache,
  } = fakeServer();
  guild2.members.me = { roles: { highest: { position: 50 } } };
  for (const [id, name] of [['g1', 'Ospite · Vuota'], ['g2', 'Ospite · Piena'], ['g3', 'Ospite · Orfano'], ['x', 'Streamer'], ['y', 'Hashira']]) {
    guild2.roles.cache.set(id, mkRole(id, name));
  }
  cache.set('a', mkRoom('a', '🎥 Vuota', 0, 'g1'));
  cache.set('b', mkRoom('b', '🎥 Piena', 2, 'g2'));
  await livestudio.onReady({ guilds: { cache: new Map([['g', guild2]]) } });
  assert.deepEqual(deleted, ['a']);
  assert.deepEqual(deletedRoles.sort(), ['g1', 'g3']);
  assert.ok(guild2.roles.cache.has('g2') && guild2.roles.cache.has('x') && guild2.roles.cache.has('y'));
});
