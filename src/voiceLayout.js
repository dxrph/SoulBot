const { ChannelType } = require('discord.js');

// Temporary rooms created from ➕ Create Room start with this prefix.
const TEMP_PREFIX = '🔊 ';
// Fixed AFK room in ⚔️ THE BATTLEFIELD: always kept last in its category.
const AFK_NAME = '🌙 AFK';

// Self-balancing match rooms. Each group keeps at least `min` rooms, plus one
// empty extra when all of them are full. Empty rooms above that are removed,
// but never below `min`. New Ranked rooms use limit 2 (Valve: solo or duo).
const GROUPS = [
  { prefix: '🏆 Ranked', limit: 2, min: 4 },
  { prefix: '🎲 Casual', limit: 6, min: 3 },
  { prefix: '👥 Duo', limit: 2, min: 3 },
  { prefix: '👥 Trio', limit: 3, min: 3 },
];

// Pause between channel creations so Discord rate limits are respected.
const CREATE_DELAY_MS = 1000;

const isAfk = (ch) => ch.name === AFK_NAME;
const isTempRoom = (ch) => ch.name.startsWith(TEMP_PREFIX);
const numberOf = (name) => Number(name.match(/\s(\d+)\s/)?.[1] ?? 0);

function sortVoice(channels) {
  return [...channels].sort((a, b) => {
    const d = (a.rawPosition ?? 0) - (b.rawPosition ?? 0);
    if (d !== 0) return d;
    return String(a.id).localeCompare(String(b.id));
  });
}

function voiceSiblings(channels, parentId) {
  return sortVoice(
    [...channels].filter((c) => c.type === ChannelType.GuildVoice && c.parentId === parentId),
  );
}

// Desired order in a voice category:
// ➕ Create Room, then 🔊 temp rooms, then the other fixed rooms
// (with each matchmaking group kept together and numbered), then 🌙 AFK last.
function desiredOrder(siblings, { hubId } = {}) {
  const sorted = sortVoice(siblings);
  const afk = sorted.filter(isAfk);
  let order = sorted.filter((c) => !isAfk(c));

  for (const g of GROUPS) {
    const rooms = order
      .filter((c) => c.name.startsWith(`${g.prefix} `))
      .sort((a, b) => numberOf(a.name) - numberOf(b.name) || (a.rawPosition ?? 0) - (b.rawPosition ?? 0));
    if (!rooms.length) continue;
    const firstIdx = order.findIndex((c) => c.name.startsWith(`${g.prefix} `));
    order = order.filter((c) => !c.name.startsWith(`${g.prefix} `));
    order.splice(firstIdx, 0, ...rooms);
  }

  const temps = order.filter(isTempRoom);
  if (hubId && temps.length) {
    order = order.filter((c) => !isTempRoom(c));
    const hubIdx = order.findIndex((c) => c.id === hubId);
    const at = hubIdx === -1 ? 0 : hubIdx + 1;
    order.splice(at, 0, ...temps);
  }

  return [...order, ...afk].map((c) => c.id);
}

function planPositions(siblings, desiredIds) {
  const current = sortVoice(siblings).map((c) => c.id);
  if (current.length !== desiredIds.length || desiredIds.some((id) => !current.includes(id))) {
    return [];
  }
  if (current.every((id, i) => id === desiredIds[i])) return [];
  return desiredIds.map((id, position) => ({ channel: id, position }));
}

async function applyVoiceLayout(guild, parentId, { hubId } = {}) {
  if (!guild || !parentId) return;
  const siblings = voiceSiblings(guild.channels.cache.values(), parentId);
  if (!siblings.length) return;
  const moves = planPositions(siblings, desiredOrder(siblings, { hubId }));
  if (!moves.length) return;
  await guild.channels.setPositions(moves);
}

function parentIdsToLayout(channels, hub) {
  const ids = new Set();
  if (hub?.parentId) ids.add(hub.parentId);
  for (const c of channels) {
    if (c.type !== ChannelType.GuildVoice || !c.parentId) continue;
    if (isAfk(c) || isTempRoom(c) || GROUPS.some((g) => c.name.startsWith(`${g.prefix} `))) {
      ids.add(c.parentId);
    }
  }
  return [...ids];
}

function nextRoomName(prefix, limit, names) {
  const used = new Set(names.map(numberOf));
  let n = 1;
  while (used.has(n)) n += 1;
  return `${prefix} ${n} (${limit})`;
}

// rooms: [{ id, name, members }] — members is the number of people inside.
// Keep at least g.min rooms, and always one empty (occupied + 1), whichever is larger.
function planBalance(rooms, g) {
  const occupied = rooms.filter((r) => r.members > 0);
  const empty = rooms.filter((r) => r.members === 0);
  const target = Math.max(g.min, occupied.length + 1);
  if (rooms.length < target) return { create: target - rooms.length, deleteIds: [] };
  if (rooms.length > target) {
    const deleteIds = empty
      .slice()
      .sort((a, b) => numberOf(b.name) - numberOf(a.name))
      .slice(0, rooms.length - target)
      .map((r) => r.id);
    return { create: 0, deleteIds };
  }
  return { create: 0, deleteIds: [] };
}

function needsUserLimit(room, g) {
  return room.userLimit !== g.limit;
}

module.exports = {
  TEMP_PREFIX,
  AFK_NAME,
  GROUPS,
  CREATE_DELAY_MS,
  nextRoomName,
  planBalance,
  needsUserLimit,
  isAfk,
  isTempRoom,
  numberOf,
  sortVoice,
  voiceSiblings,
  desiredOrder,
  planPositions,
  applyVoiceLayout,
  parentIdsToLayout,
};
