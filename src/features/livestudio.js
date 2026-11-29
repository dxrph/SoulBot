// 🎙️ STUDIO LIVE: streamers with the Streamer role open their own temporary voice room from a panel
// (button -> modal with the room name). The room closes by itself when it is empty.
// Owner = whoever holds the ManageChannels overwrite on the room, so nothing is stored.
const {
  PermissionFlagsBits: V, ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
  ModalBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
} = require('discord.js');
const { categories, settings } = require('../template');
const { roleMap, channelByKey, isStaff } = require('../util');
const { palette, LINE, withFooter, baseEmbed } = require('../style');
const { rateGuard } = require('../rateGuard');
const { roleColors } = require('../roleSetup');
const {
  sanitizeRoomName, fallbackName, parseLimit, roomChannelName, isLiveRoom, canCreateRoom, ownerOf, roomOverwrites,
  guestRoleName, findGuestRoleId, orphanGuestRoles, isRoomLocked, formatRoomStatus,
} = require('../liveRooms');

const CFG = settings.liveRooms;
const STUDIO = categories.find((c) => c.studio);
const RENAME_LIMIT = 2; // Discord allows about 2 name changes per channel every 10 minutes
const renames = rateGuard(RENAME_LIMIT, 10 * 60_000);
const creations = rateGuard(1, CFG.createCooldownSeconds * 1000);
const timers = new Map(); // roomId -> pending delete timer
const creating = new Set(); // userIds with a creation in progress

const PANEL_TITLE = '🎙️ Stanze live';
const ROOM_TITLE = '🎛️ Il tuo studio';
const ephemeral = (i, content) => i.reply({ content, flags: MessageFlags.Ephemeral });

const studioCategory = (guild) => guild.channels.cache
  .find((c) => c.type === ChannelType.GuildCategory && c.name === STUDIO.name) ?? null;
const isRoom = (guild, ch) => isLiveRoom(ch, studioCategory(guild), CFG.prefix);
const liveRooms = (guild) => guild.channels.cache.filter((c) => isRoom(guild, c));
const canCreate = (member, R) => canCreateRoom({
  hasStreamerRole: Boolean(R.streamer && member.roles.cache.has(R.streamer.id)),
  isStaff: isStaff(member),
  isAdmin: member.permissions.has(V.Administrator),
});

// Guest role of a room (temporary role the owner hands out). Found through the overwrite on the room.
const guestRoleId = (guild, room) => findGuestRoleId(room.permissionOverwrites.cache.values(), (id) => guild.roles.cache.get(id), CFG.rolePrefix);

// Deletes guest roles that no live room points to. Never touches a role without the prefix.
async function sweepRoles(guild) {
  if (creating.size) return; // a role may exist a moment before its room does
  const me = guild.members.me;
  if (!me) return;
  await guild.roles.fetch().catch(() => {});
  const used = new Set([...liveRooms(guild).values()].map((r) => guestRoleId(guild, r)).filter(Boolean));
  const orphans = orphanGuestRoles([...guild.roles.cache.values()], used, {
    prefix: CFG.rolePrefix, botPosition: me.roles.highest.position, minAgeMs: CFG.roleMinAgeSeconds * 1000,
  });
  for (const id of orphans) await guild.roles.delete(id, 'Ruolo ospite di una stanza live chiusa').catch(() => {});
}

// Deletes a room together with its guest role
async function deleteRoom(guild, room, reason) {
  const roleId = guestRoleId(guild, room);
  renames.forget(room.id);
  await room.delete(reason).catch(() => {});
  if (roleId) await guild.roles.delete(roleId, reason).catch(() => {});
}

// ---- panels -----------------------------------------------------------------------------------
function studioPanel() {
  return {
    embeds: [withFooter(baseEmbed(palette.accent)
      .setTitle(PANEL_TITLE)
      .setDescription(`Apri il tuo dominio vocale. Niente rituale: un pulsante e sei in onda.\n${LINE}`)
      .addFields(
        { name: '1️⃣  Crea', value: 'Scegli il nome e, se vuoi, un limite di persone.' },
        { name: '2️⃣  Entra', value: 'Ti sposto in vocale, oppure ti mando il link.' },
        { name: '3️⃣  Invita', value: 'Dai il ruolo **Ospite** a chi deve entrare. Esci e resta vuota: sparisce tutto.' },
        { name: '\u200b', value: `${LINE}\n🎟️ Serve il ruolo **Streamer** — chiedilo a ONYZUK4. La stanza nasce **chiusa**.` },
      ))],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('lstudio:create').setLabel('Crea la tua stanza').setEmoji('🎙️').setStyle(ButtonStyle.Primary),
    )],
  };
}

function roomPanel({
  owner, guestRole = null, locked = true, limit = 0, guests = 0,
}) {
  const status = formatRoomStatus({
    ownerId: owner.id, locked, limit, guests, guestRoleId: guestRole?.id ?? null,
  });
  return {
    content: `<@${owner.id}>`,
    allowedMentions: { users: [owner.id] },
    embeds: [withFooter(baseEmbed(locked ? palette.accent : palette.primary)
      .setTitle(ROOM_TITLE)
      .setDescription(`Solo tu e lo staff muovete i fili. Resta vuota, e sparisce — stanza e ruolo.\n${LINE}`)
      .addFields(
        { name: '👑 Proprietario', value: status.owner, inline: true },
        { name: '📡 Stato', value: status.state, inline: true },
        { name: '\u200b', value: '\u200b', inline: false }, // breaks the row so the next two sit side by side (Discord does 3 inline per row)
        { name: '👥 Limite', value: status.limit, inline: true },
        { name: '🎟️ Ospiti', value: status.guests, inline: true },
      ))],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('lstudio:grant').setLabel('Dai accesso').setEmoji('🎟️').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('lstudio:revoke').setLabel('Togli accesso').setEmoji('🚫').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('lstudio:kick').setLabel('Caccia').setEmoji('🚪').setStyle(ButtonStyle.Danger),
      ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('lstudio:rename').setLabel('Rinomina').setEmoji('✏️').setStyle(ButtonStyle.Secondary),
        locked
          ? new ButtonBuilder().setCustomId('lstudio:lock').setLabel('Apri').setEmoji('🔓').setStyle(ButtonStyle.Success)
          : new ButtonBuilder().setCustomId('lstudio:lock').setLabel('Chiudi').setEmoji('🔒').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('lstudio:limit').setLabel('Limite').setEmoji('👥').setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}

function panelForRoom(room, guild) {
  const R = roleMap(guild);
  const ownerId = ownerOf(room.permissionOverwrites.cache.values());
  const roleId = guestRoleId(guild, room);
  const guestRole = roleId ? guild.roles.cache.get(roleId) : null;
  return roomPanel({
    owner: { id: ownerId },
    guestRole,
    locked: isRoomLocked(room.permissionOverwrites, guild.roles.everyone.id, R.player?.id),
    limit: room.userLimit ?? 0,
    guests: guestRole?.members?.size ?? 0,
  });
}

async function refreshRoomPanel(room, message) {
  const payload = panelForRoom(room, room.guild);
  if (message?.embeds?.[0]?.title === ROOM_TITLE) {
    await message.edit(payload).catch(() => {});
    return;
  }
  const recent = await room.messages.fetch({ limit: 20 }).catch(() => null);
  const mine = recent && [...recent.values()].find((m) => m.author?.id === room.client?.user?.id && m.embeds[0]?.title === ROOM_TITLE);
  if (mine) await mine.edit(payload).catch(() => {});
}

// ---- deleting empty rooms ---------------------------------------------------------------------
function cancelDelete(id) {
  const t = timers.get(id);
  if (t) clearTimeout(t);
  timers.delete(id);
}

function scheduleDelete(guild, room, seconds) {
  cancelDelete(room.id);
  const t = setTimeout(async () => {
    timers.delete(room.id);
    const ch = guild.channels.cache.get(room.id);
    if (!ch || !isRoom(guild, ch) || ch.members.size > 0) return;
    await deleteRoom(guild, ch, 'Stanza live vuota');
  }, seconds * 1000);
  t.unref?.();
  timers.set(room.id, t);
}

// ---- create -----------------------------------------------------------------------------------
async function openCreate(i) {
  const R = roleMap(i.guild);
  if (!R.streamer) return ephemeral(i, 'Il ruolo Streamer non esiste ancora: chiedi a ONYZUK4 di usare /add-tools.');
  if (!canCreate(i.member, R)) return ephemeral(i, 'Per aprire una stanza serve il ruolo **Streamer**. Chiedilo a ONYZUK4.');
  const mine = liveRooms(i.guild).find((r) => ownerOf(r.permissionOverwrites.cache.values()) === i.user.id);
  if (mine) return ephemeral(i, `Hai già una stanza: <#${mine.id}>. Chiudila (esci e resta vuota) prima di aprirne un'altra.`);
  if (liveRooms(i.guild).size >= CFG.maxRooms) return ephemeral(i, `Ci sono già ${CFG.maxRooms} stanze live aperte. Riprova tra poco.`);
  return i.showModal(new ModalBuilder().setCustomId('lstudio:create-modal').setTitle('Nuova stanza live')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('name').setLabel('Nome della stanza').setStyle(TextInputStyle.Short)
          .setMaxLength(CFG.maxNameLength).setRequired(true).setPlaceholder('es. Ranked con Luca'),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('limit').setLabel('Limite di persone (facoltativo)')
          .setStyle(TextInputStyle.Short).setMaxLength(2).setRequired(false).setPlaceholder('vuoto = nessuno, max 99'),
      ),
    ));
}

async function createSubmit(i) {
  const R = roleMap(i.guild);
  const category = studioCategory(i.guild);
  if (!R.streamer || !category) return ephemeral(i, 'Lo studio live non è pronto: ONYZUK4 deve usare /add-tools.');
  if (!canCreate(i.member, R)) return ephemeral(i, 'Per aprire una stanza serve il ruolo **Streamer**.');
  if (creating.has(i.user.id)) return ephemeral(i, 'Sto già creando la tua stanza, un attimo.');
  if (liveRooms(i.guild).find((r) => ownerOf(r.permissionOverwrites.cache.values()) === i.user.id)) {
    return ephemeral(i, 'Hai già una stanza aperta.');
  }
  if (liveRooms(i.guild).size >= CFG.maxRooms) return ephemeral(i, `Ci sono già ${CFG.maxRooms} stanze live aperte.`);
  const wait = creations.wait(i.user.id);
  if (wait) return ephemeral(i, `Calma, riprova tra ${Math.ceil(wait / 1000)} secondi.`);
  const limit = parseLimit(i.fields.getTextInputValue('limit'));
  if (limit === null) return ephemeral(i, 'Il limite deve essere un numero tra 0 e 99 (o lascialo vuoto).');

  creating.add(i.user.id);
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const name = sanitizeRoomName(i.fields.getTextInputValue('name'), CFG.maxNameLength) || fallbackName(i.member.displayName, CFG.maxNameLength);
    creations.hit(i.user.id);
    // temporary guest role for this room: no permissions, not hoisted (new roles land under the bot)
    let guestRole = null;
    if (i.guild.roles.cache.size < CFG.maxServerRoles) {
      guestRole = await i.guild.roles.create({
        name: guestRoleName(CFG.rolePrefix, name), ...roleColors(CFG.roleColor), hoist: false, mentionable: false, permissions: [],
        reason: `Ruolo ospite della stanza live di ${i.user.tag}`,
      }).catch((err) => { console.error(err); return null; });
    }
    const room = await i.guild.channels.create({
      name: roomChannelName(CFG.prefix, name),
      type: ChannelType.GuildVoice,
      parent: category.id,
      userLimit: limit,
      reason: `Stanza live di ${i.user.tag}`,
      permissionOverwrites: roomOverwrites({
        parentOverwrites: [...category.permissionOverwrites.cache.values()],
        everyoneId: i.guild.roles.everyone.id,
        playerId: R.player?.id,
        ownerId: i.user.id,
        guestRoleId: guestRole?.id,
      }),
    }).catch(async (err) => {
      if (guestRole) await i.guild.roles.delete(guestRole.id, 'Stanza non creata').catch(() => {});
      throw err;
    });
    scheduleDelete(i.guild, room, CFG.neverJoinedSeconds); // cancelled as soon as someone joins
    let moved = false;
    if (i.member.voice?.channelId) moved = await i.member.voice.setChannel(room).then(() => true, () => false);
    await room.send(roomPanel({
      owner: i.member, guestRole, locked: true, limit, guests: 0,
    })).catch(() => {});
    const roleBit = guestRole ? ` Ruolo ospiti: <@&${guestRole.id}>.` : '';
    await i.editReply(moved
      ? `🎙️ **${name}** è pronta, ti ho spostato dentro.${roleBit}`
      : `🎙️ **${name}** è pronta: entra in <#${room.id}> entro ${Math.round(CFG.neverJoinedSeconds / 60)} minuti, o si chiude.${roleBit}`);
  } catch (err) {
    console.error(err);
    await i.editReply('Non sono riuscito a creare la stanza, riprova tra poco.').catch(() => {});
  } finally {
    creating.delete(i.user.id);
  }
}

// ---- owner controls ---------------------------------------------------------------------------
async function rename(i, room) {
  const wait = renames.wait(room.id);
  if (wait) return ephemeral(i, `Discord concede solo ${RENAME_LIMIT} cambi di nome ogni 10 minuti. Riprova tra ${Math.ceil(wait / 60_000)} min.`);
  return i.showModal(new ModalBuilder().setCustomId('lstudio:rename-modal').setTitle('Rinomina la stanza')
    .addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('name').setLabel('Nuovo nome').setStyle(TextInputStyle.Short)
        .setMaxLength(CFG.maxNameLength).setRequired(true).setPlaceholder('es. Ranked con Luca'),
    )));
}

async function renameSubmit(i, room) {
  const wait = renames.wait(room.id);
  if (wait) return ephemeral(i, `Troppi cambi di nome: riprova tra ${Math.ceil(wait / 60_000)} min.`);
  const name = sanitizeRoomName(i.fields.getTextInputValue('name'), CFG.maxNameLength);
  if (!name) return ephemeral(i, 'Un nome vuoto? Nemmeno Mahito è così senza forma.');
  renames.hit(room.id);
  await room.setName(roomChannelName(CFG.prefix, name), `Rinominata da ${i.user.tag}`);
  const roleId = guestRoleId(i.guild, room);
  if (roleId) await i.guild.roles.cache.get(roleId)?.setName(guestRoleName(CFG.rolePrefix, name), 'Stanza rinominata').catch(() => {});
  await refreshRoomPanel(room, i.message);
  return ephemeral(i, `✅ Ora si chiama **${name}**.`);
}

async function toggleLock(i, room) {
  const R = roleMap(i.guild);
  const targets = [i.guild.roles.everyone, R.player].filter(Boolean);
  const locked = targets.some((r) => room.permissionOverwrites.cache.get(r.id)?.deny.has(V.Connect));
  for (const r of targets) await room.permissionOverwrites.edit(r, { Connect: locked ? null : false });
  if (!locked) {
    // who is already inside keeps the way back after a disconnect: they get the guest role
    const roleId = guestRoleId(i.guild, room);
    for (const m of room.members.values()) {
      if (m.user.bot) continue;
      if (roleId) await m.roles.add(roleId, 'Era nella stanza quando è stata chiusa').catch(() => {});
      else await room.permissionOverwrites.edit(m.id, { Connect: true }).catch(() => {});
    }
  }
  await refreshRoomPanel(room, i.message);
  return ephemeral(i, locked
    ? '🔓 Aperta: entra chi ha il ruolo Egoisti.'
    : '🔒 Chiusa: entra solo chi ha il ruolo Ospite, e lo staff.');
}

const limitModal = () => new ModalBuilder().setCustomId('lstudio:limit-modal').setTitle('Limite di persone')
  .addComponents(new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId('limit').setLabel('Numero massimo (0 o vuoto = nessuno)')
      .setStyle(TextInputStyle.Short).setMaxLength(2).setRequired(false).setPlaceholder('es. 6'),
  ));

async function limitSubmit(i, room) {
  const n = parseLimit(i.fields.getTextInputValue('limit'));
  if (n === null) return ephemeral(i, 'Serve un numero tra 0 e 99.');
  await room.setUserLimit(n, `Limite impostato da ${i.user.tag}`);
  await refreshRoomPanel(room, i.message);
  return ephemeral(i, n ? `👥 Limite: **${n}**.` : '👥 Nessun limite.');
}

const pickUser = (i, customId, content, placeholder) => i.reply({
  content,
  components: [new ActionRowBuilder().addComponents(
    new UserSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).setMaxValues(1),
  )],
  flags: MessageFlags.Ephemeral,
});

async function grantSubmit(i, room) {
  const targetId = i.values[0];
  const target = await i.guild.members.fetch(targetId).catch(() => null); // fetched: the select menu may carry a raw member
  if (!target || target.user.bot) return i.update({ content: 'Scegli una persona del server, non un bot.', components: [] });
  const roleId = guestRoleId(i.guild, room);
  // a "Caccia" is a member overwrite that beats the role: lift it
  if (room.permissionOverwrites.cache.get(targetId)?.deny.has(V.Connect)) await room.permissionOverwrites.edit(targetId, { Connect: null }).catch(() => {});
  if (roleId) await target.roles.add(roleId, `Accesso dato da ${i.user.tag}`);
  else await room.permissionOverwrites.edit(targetId, { ViewChannel: true, Connect: true, Speak: true }); // no guest role (role limit reached)
  await refreshRoomPanel(room);
  return i.update({ content: `🎟️ <@${targetId}> può entrare. Mandagli il link della stanza.`, components: [], allowedMentions: { parse: [] } });
}

async function revokeSubmit(i, room) {
  const targetId = i.values[0];
  const target = await i.guild.members.fetch(targetId).catch(() => null); // fetched: the select menu may carry a raw member
  if (!target) return i.update({ content: 'Non trovo questa persona nel server.', components: [] });
  if (targetId === ownerOf(room.permissionOverwrites.cache.values())) return i.update({ content: 'Il proprietario entra sempre: non si può togliere l\'accesso.', components: [] });
  const roleId = guestRoleId(i.guild, room);
  if (roleId) await target.roles.remove(roleId, `Accesso tolto da ${i.user.tag}`).catch(() => {});
  if (room.permissionOverwrites.cache.has(targetId)) await room.permissionOverwrites.delete(targetId).catch(() => {});
  // if it is inside and the room is closed, it goes out with the access (staff stay)
  const closed = room.permissionOverwrites.cache.get(i.guild.roles.everyone.id)?.deny.has(V.Connect);
  const inside = room.members.get(targetId);
  if (inside && closed && !isStaff(inside)) await inside.voice.disconnect(`Accesso tolto da ${i.user.tag}`).catch(() => {});
  await refreshRoomPanel(room);
  return i.update({ content: `🚫 Accesso tolto a <@${targetId}>.`, components: [], allowedMentions: { parse: [] } });
}

async function kickSubmit(i, room) {
  const targetId = i.values[0];
  const target = room.members.get(targetId);
  if (targetId === i.user.id) return i.update({ content: 'Cacciare te stesso? Esci e basta.', components: [] });
  if (target && isStaff(target)) return i.update({ content: 'Lo staff non si caccia.', components: [] });
  if (targetId === ownerOf(room.permissionOverwrites.cache.values())) return i.update({ content: 'Il proprietario non si caccia dalla sua stanza.', components: [] });
  // block the way back too (works while the room is open to everyone)
  await room.permissionOverwrites.edit(targetId, { Connect: false }).catch(() => {});
  const roleId = guestRoleId(i.guild, room);
  if (roleId && target) await target.roles.remove(roleId, `Cacciato da ${i.user.tag}`).catch(() => {});
  if (target) await target.voice.disconnect(`Cacciato da ${i.user.tag}`).catch(() => {});
  await refreshRoomPanel(room);
  return i.update({ content: `🚪 <@${targetId}> è fuori.`, components: [] });
}

async function onInteraction(i) {
  if (!CFG.enabled || !i.customId?.startsWith('lstudio:')) return;
  try {
    if (i.customId === 'lstudio:create') return await openCreate(i);
    if (i.customId === 'lstudio:create-modal') return await createSubmit(i);

    const room = i.channel;
    if (!room || !isRoom(i.guild, room)) return await ephemeral(i, 'Questi comandi funzionano solo nelle stanze create dal pannello 🎛️┃crea-stanza-live.');
    const owner = ownerOf(room.permissionOverwrites.cache.values());
    if (owner !== i.user.id && !isStaff(i.member)) return await ephemeral(i, 'Solo il proprietario della stanza può usarlo.');
    switch (i.customId) {
      case 'lstudio:rename': return await rename(i, room);
      case 'lstudio:rename-modal': return await renameSubmit(i, room);
      case 'lstudio:lock': return await toggleLock(i, room);
      case 'lstudio:limit': return await i.showModal(limitModal());
      case 'lstudio:limit-modal': return await limitSubmit(i, room);
      case 'lstudio:grant': return await pickUser(i, 'lstudio:grant-select', 'A chi dai accesso?', 'Scegli un ospite');
      case 'lstudio:grant-select': return await grantSubmit(i, room);
      case 'lstudio:revoke': return await pickUser(i, 'lstudio:revoke-select', 'A chi togli l\'accesso?', 'Scegli a chi toglierlo');
      case 'lstudio:revoke-select': return await revokeSubmit(i, room);
      case 'lstudio:kick': return await pickUser(i, 'lstudio:kick-select', 'Chi vuoi cacciare?', 'Scegli chi cacciare');
      case 'lstudio:kick-select': return await kickSubmit(i, room);
      default: return undefined;
    }
  } catch (err) {
    console.error(err);
    if (!i.replied && !i.deferred) await ephemeral(i, 'Non ci sono riuscito, riprova tra poco.').catch(() => {});
  }
}

// ---- lifecycle --------------------------------------------------------------------------------
function init(client) {
  if (!CFG.enabled) return;
  client.on('voiceStateUpdate', (oldS, newS) => {
    try {
      const { guild } = newS;
      if (oldS.channelId === newS.channelId) return;
      if (newS.channel && isRoom(guild, newS.channel)) cancelDelete(newS.channel.id);
      const left = oldS.channel;
      if (left && isRoom(guild, left) && left.members.size === 0) scheduleDelete(guild, left, CFG.graceSeconds);
    } catch (err) {
      console.error(err);
    }
  });
  // a room deleted by hand leaves its guest role behind: sweep it (now, and again once it is old enough)
  client.on('channelDelete', (ch) => {
    if (ch.type !== ChannelType.GuildVoice || !ch.guild) return;
    sweepRoles(ch.guild).catch(console.error);
    const t = setTimeout(() => sweepRoles(ch.guild).catch(console.error), (CFG.roleMinAgeSeconds + 5) * 1000);
    t.unref?.();
  });
}

// After a restart the timers are gone: empty rooms are removed now, rooms with people keep working
// (their owner is read from the overwrites). Rooms nobody has joined yet get a fresh timer.
async function onReady(client) {
  if (!CFG.enabled) return;
  for (const g of client.guilds.cache.values()) {
    for (const room of liveRooms(g).values()) {
      if (room.members.size === 0) await deleteRoom(g, room, 'Stanza live vuota (riavvio)');
    }
    await sweepRoles(g);
  }
}

const panels = { livepanel: () => studioPanel() };

module.exports = {
  init, onReady, onInteraction, panels, studioPanel, roomPanel, panelForRoom, PANEL_TITLE, ROOM_TITLE,
};
