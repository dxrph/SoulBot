// 🎙️ STUDIO LIVE: streamers with the Streamer role open their own temporary voice room from a panel
// (button -> modal with the room name). The room closes by itself when it is empty.
// Owner = whoever holds the ManageChannels overwrite on the room, so nothing is stored.
const {
  PermissionFlagsBits: V, ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
  ModalBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
} = require('discord.js');
const { categories, settings } = require('../template');
const { roleMap, channelByKey, isStaff } = require('../util');
const { palette, withFooter, baseEmbed } = require('../style');
const { rateGuard } = require('../rateGuard');
const {
  sanitizeRoomName, fallbackName, parseLimit, roomChannelName, isLiveRoom, canCreateRoom, ownerOf, roomOverwrites,
} = require('../liveRooms');

const CFG = settings.liveRooms;
const STUDIO = categories.find((c) => c.studio);
const RENAME_LIMIT = 2; // Discord allows about 2 name changes per channel every 10 minutes
const renames = rateGuard(RENAME_LIMIT, 10 * 60_000);
const creations = rateGuard(1, CFG.createCooldownSeconds * 1000);
const timers = new Map(); // roomId -> pending delete timer
const creating = new Set(); // userIds with a creation in progress

const PANEL_TITLE = '🎙️ Stanze live';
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

// ---- panels -----------------------------------------------------------------------------------
function studioPanel() {
  return {
    embeds: [withFooter(baseEmbed(palette.accent)
      .setTitle(PANEL_TITLE)
      .setDescription(
        'Fai live o giochi con gli amici? Apri la tua stanza vocale con un click.\n\n' +
        '**1.** Premi **Crea la tua stanza** e scegli il nome (e, se vuoi, il limite di persone).\n' +
        '**2.** Il bot ti sposta dentro, se sei già in una vocale. Altrimenti entra dal link che ti manda.\n' +
        '**3.** Nella chat della stanza trovi i comandi: rinomina, apri/chiudi, limite, invita, caccia.\n' +
        '**4.** Quando esci e resta vuota, la stanza si chiude da sola.\n\n' +
        '🔒 La stanza nasce **chiusa**: entra solo chi inviti (e lo staff). La puoi aprire a tutti quando vuoi.\n' +
        '*Serve il ruolo **Streamer**: chiedilo a ONYZUK4.*',
      ))],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('lstudio:create').setLabel('Crea la tua stanza').setEmoji('🎙️').setStyle(ButtonStyle.Primary),
    )],
  };
}

function roomPanel(owner) {
  return {
    content: `<@${owner.id}>`,
    allowedMentions: { users: [owner.id] },
    embeds: [withFooter(baseEmbed(palette.primary)
      .setTitle('🎛️ Il tuo studio')
      .setDescription(
        `La stanza è tua, <@${owner.id}>. Solo tu (e lo staff) puoi usare i pulsanti.\n` +
        '✏️ **Rinomina** · 🔓 **Apri/Chiudi** · 👥 **Limite** · ➕ **Invita** · 🚪 **Caccia**\n' +
        '*Nasce chiusa: invita chi vuoi in stanza. Si chiude da sola quando resta vuota.*',
      ))],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('lstudio:rename').setLabel('Rinomina').setEmoji('✏️').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('lstudio:lock').setLabel('Apri/Chiudi').setEmoji('🔓').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('lstudio:limit').setLabel('Limite').setEmoji('👥').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('lstudio:invite').setLabel('Invita').setEmoji('➕').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('lstudio:kick').setLabel('Caccia').setEmoji('🚪').setStyle(ButtonStyle.Danger),
    )],
  };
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
    renames.forget(ch.id);
    await ch.delete('Stanza live vuota').catch(() => {});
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
  return i.showModal(new ModalBuilder().setCustomId('lstudio:create-modal').setTitle('Crea la tua stanza live')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('name').setLabel('Nome della stanza').setStyle(TextInputStyle.Short)
          .setMaxLength(CFG.maxNameLength).setRequired(true).setPlaceholder('Es. Ranked con Luca'),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('limit').setLabel('Limite di persone (vuoto = nessuno, max 99)')
          .setStyle(TextInputStyle.Short).setMaxLength(2).setRequired(false),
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
      }),
    });
    scheduleDelete(i.guild, room, CFG.neverJoinedSeconds); // cancelled as soon as someone joins
    let moved = false;
    if (i.member.voice?.channelId) moved = await i.member.voice.setChannel(room).then(() => true, () => false);
    await room.send(roomPanel(i.member)).catch(() => {});
    await i.editReply(moved
      ? `🎙️ Stanza **${name}** pronta, ti ho spostato dentro. I comandi sono nella chat della stanza.`
      : `🎙️ Stanza **${name}** pronta: entra da qui <#${room.id}> entro ${Math.round(CFG.neverJoinedSeconds / 60)} minuti, altrimenti si chiude. I comandi sono nella chat della stanza.`);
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
        .setMaxLength(CFG.maxNameLength).setRequired(true),
    )));
}

async function renameSubmit(i, room) {
  const wait = renames.wait(room.id);
  if (wait) return ephemeral(i, `Troppi cambi di nome: riprova tra ${Math.ceil(wait / 60_000)} min.`);
  const name = sanitizeRoomName(i.fields.getTextInputValue('name'), CFG.maxNameLength);
  if (!name) return ephemeral(i, 'Un nome vuoto? Nemmeno Mahito è così senza forma.');
  renames.hit(room.id);
  await room.setName(roomChannelName(CFG.prefix, name), `Rinominata da ${i.user.tag}`);
  return ephemeral(i, `Fatto: la stanza ora si chiama **${name}**.`);
}

async function toggleLock(i, room) {
  const R = roleMap(i.guild);
  const targets = [i.guild.roles.everyone, R.player].filter(Boolean);
  const locked = targets.some((r) => room.permissionOverwrites.cache.get(r.id)?.deny.has(V.Connect));
  for (const r of targets) await room.permissionOverwrites.edit(r, { Connect: locked ? null : false });
  if (!locked) {
    // who is already inside can come back after a disconnect
    for (const m of room.members.values()) await room.permissionOverwrites.edit(m.id, { Connect: true }).catch(() => {});
  }
  return ephemeral(i, locked ? '🔓 Stanza aperta: entra chiunque abbia il ruolo Egoisti.' : '🔒 Stanza chiusa: entra solo chi hai invitato (e lo staff).');
}

const limitModal = () => new ModalBuilder().setCustomId('lstudio:limit-modal').setTitle('Limite di persone')
  .addComponents(new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId('limit').setLabel('Numero massimo (vuoto o 0 = nessun limite, max 99)')
      .setStyle(TextInputStyle.Short).setMaxLength(2).setRequired(false),
  ));

async function limitSubmit(i, room) {
  const n = parseLimit(i.fields.getTextInputValue('limit'));
  if (n === null) return ephemeral(i, 'Serve un numero tra 0 e 99.');
  await room.setUserLimit(n, `Limite impostato da ${i.user.tag}`);
  return ephemeral(i, n ? `👥 Limite: **${n}** persone.` : '👥 Nessun limite.');
}

const pickUser = (i, customId, content, placeholder) => i.reply({
  content,
  components: [new ActionRowBuilder().addComponents(
    new UserSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).setMaxValues(1),
  )],
  flags: MessageFlags.Ephemeral,
});

async function inviteSubmit(i, room) {
  const targetId = i.values[0];
  const target = i.users?.get(targetId);
  if (!target || target.bot) return i.update({ content: 'Scegli una persona, non un bot.', components: [] });
  await room.permissionOverwrites.edit(targetId, { ViewChannel: true, Connect: true, Speak: true });
  return i.update({ content: `➕ <@${targetId}> può entrare in <#${room.id}>. Mandagli il link!`, components: [] });
}

async function kickSubmit(i, room) {
  const targetId = i.values[0];
  const target = room.members.get(targetId);
  if (targetId === i.user.id) return i.update({ content: 'Cacciare te stesso? Esci e basta.', components: [] });
  if (target && isStaff(target)) return i.update({ content: 'Lo staff non si caccia.', components: [] });
  // block the way back too (works while the room is open to everyone)
  await room.permissionOverwrites.edit(targetId, { Connect: false }).catch(() => {});
  if (target) await target.voice.disconnect(`Cacciato da ${i.user.tag}`).catch(() => {});
  return i.update({ content: `🚪 <@${targetId}> non può più entrare in questa stanza.`, components: [] });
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
      case 'lstudio:invite': return await pickUser(i, 'lstudio:invite-select', 'Chi vuoi invitare?', 'Scegli chi può entrare');
      case 'lstudio:invite-select': return await inviteSubmit(i, room);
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
}

// After a restart the timers are gone: empty rooms are removed now, rooms with people keep working
// (their owner is read from the overwrites). Rooms nobody has joined yet get a fresh timer.
async function onReady(client) {
  if (!CFG.enabled) return;
  for (const g of client.guilds.cache.values()) {
    for (const room of liveRooms(g).values()) {
      if (room.members.size === 0) await room.delete('Stanza live vuota (riavvio)').catch(() => {});
    }
  }
}

const panels = { livepanel: () => studioPanel() };

module.exports = {
  init, onReady, onInteraction, panels, studioPanel, roomPanel, PANEL_TITLE,
};
