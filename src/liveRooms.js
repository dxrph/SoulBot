// Pure helpers for the live studio rooms (no Discord calls, so they are tested without a server).
const { PermissionFlagsBits: V, PermissionsBitField } = require('discord.js');
const { mergeOw } = require('./util');

// Raw text from a modal -> a safe room name: no mentions, links, control characters, no leading symbols
function sanitizeRoomName(raw, maxLength = 40) {
  const clean = String(raw ?? '')
    .normalize('NFKC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, ' ')
    .replace(/<[@#&!:][^>]*>/g, ' ') // <@123>, <#123>, <:emoji:123>
    .replace(/(?:https?:\/\/|www\.|discord\.gg\/|discord\.com\/invite\/)\S*/gi, ' ')
    .replace(/[@`*_~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return [...clean].slice(0, maxLength).join('').trim(); // [...] keeps emoji whole
}

const fallbackName = (displayName, maxLength = 40) => sanitizeRoomName(`Stanza di ${displayName}`, maxLength) || 'Stanza live';

// '' -> 0 (no limit); anything else must be a whole number 0-99. Returns null when invalid
function parseLimit(raw) {
  const text = String(raw ?? '').trim();
  if (text === '') return 0;
  if (!/^\d{1,2}$/.test(text)) return null;
  return Number(text);
}

const roomChannelName = (prefix, name) => `${prefix}${name}`.slice(0, 100);

// Temporary rooms: voice channel, inside the studio category, with the temp prefix.
// The fixed rooms ('🔴 Live Onyzuka', '🎧 Sala Streamer') do not use the prefix, so they are never deleted.
function isLiveRoom(channel, category, prefix) {
  return Boolean(channel && category && channel.type === 2 && channel.parentId === category.id && channel.name.startsWith(prefix));
}

// Who may open a room: the Streamer role, staff, the server owner
function canCreateRoom({ hasStreamerRole, isStaff, isAdmin }) {
  return Boolean(hasStreamerRole || isStaff || isAdmin);
}

// The owner is whoever holds the ManageChannels overwrite on the room (survives a bot restart, no storage)
function ownerOf(overwrites) {
  const own = [...overwrites].find((o) => o.type === 1 && o.allow.has(V.ManageChannels));
  return own?.id ?? null;
}

// Starting permissions of a new room: copy of the category's, closed to Egoisti, full control for the owner.
// Staff keep their own role overwrites (Connect) from the category, so they can always join.
function roomOverwrites({
  parentOverwrites, everyoneId, playerId, ownerId, guestRoleId,
}) {
  return mergeOw([
    ...parentOverwrites,
    { id: everyoneId, deny: [V.Connect] },
    ...(playerId ? [{ id: playerId, deny: [V.Connect] }] : []),
    ...(guestRoleId ? [{ id: guestRoleId, allow: [V.ViewChannel, V.Connect, V.Speak, V.Stream] }] : []),
    { id: ownerId, allow: [V.ViewChannel, V.Connect, V.Speak, V.Stream, V.ManageChannels, V.MoveMembers, V.MuteMembers] },
  ]);
}

// ---- guest roles ------------------------------------------------------------------------------
const guestRoleName = (prefix, roomName) => `${prefix}${roomName}`.slice(0, 100);

// The guest role of a room = the role overwrite on it whose role carries the guest prefix
// (no mapping is stored: the overwrite on the room is the link, so it survives restarts)
function findGuestRoleId(overwrites, roleById, prefix) {
  for (const o of overwrites) {
    if (o.type !== 0) continue;
    const role = roleById(o.id);
    if (role && !role.managed && role.name.startsWith(prefix)) return role.id;
  }
  return null;
}

// Guest roles nobody points to any more. Deliberately strict: only roles that start with the prefix,
// are not managed, have no permissions, are not hoisted, sit under the bot and are not brand new.
function orphanGuestRoles(roleList, usedIds, {
  prefix, botPosition, now = Date.now(), minAgeMs = 120_000,
}) {
  return roleList.filter((r) => r.name.startsWith(prefix)
    && !r.managed
    && !r.hoist
    && BigInt(r.permissionsBitfield ?? 0) === 0n
    && r.position < botPosition
    && !usedIds.has(r.id)
    && now - r.createdTimestamp >= minAgeMs).map((r) => r.id);
}

// A room is closed when @everyone or Egoisti are denied Connect
function overwriteDeniesConnect(o) {
  const deny = o?.deny;
  if (!deny) return false;
  if (typeof deny.has === 'function') return deny.has(V.Connect);
  return PermissionsBitField.resolve(deny) & V.Connect;
}

function isRoomLocked(overwrites, everyoneId, playerId) {
  const list = overwrites?.cache ?? overwrites;
  const get = (id) => (list?.get ? list.get(id) : [...(list ?? [])].find((o) => o.id === id));
  return [everyoneId, playerId].filter(Boolean).some((id) => overwriteDeniesConnect(get(id)));
}

// Compact status lines for the room panel (pure, so the tests can check the wording)
function formatRoomStatus({
  ownerId, locked, limit = 0, guests = 0, guestRoleId = null,
}) {
  return {
    owner: `<@${ownerId}>`,
    state: locked ? '🔒 Chiusa' : '🔓 Aperta',
    limit: limit ? String(limit) : 'Nessuno',
    guests: guestRoleId ? `${guests} con accesso · <@&${guestRoleId}>` : `${guests} con accesso`,
  };
}

module.exports = {
  guestRoleName, findGuestRoleId, orphanGuestRoles, isRoomLocked, formatRoomStatus,
  sanitizeRoomName, fallbackName, parseLimit, roomChannelName, isLiveRoom, canCreateRoom, ownerOf, roomOverwrites,
};
