const { PermissionFlagsBits: V, MessageFlags } = require('discord.js');
const { roles: templateRoles } = require('../template');
const { guildSlash } = require('../slash');
const { roleMap } = require('../util');
const {
  loadMapping, validateMapping, planRoleIcons, applyPlan, summarize, LABEL,
} = require('../roleIcons');

const commands = [
  guildSlash('icone-ruoli', 'Mette le icone dei personaggi sui ruoli (solo owner, di default solo anteprima)')
    .setDefaultMemberPermissions(V.Administrator)
    .addStringOption((o) => o.setName('azione').setDescription('Anteprima (default) o applica')
      .addChoices({ name: 'anteprima (non cambia niente)', value: 'preview' }, { name: 'applica', value: 'apply' }))
    .addBooleanOption((o) => o.setName('sovrascrivi').setDescription('Cambia anche le icone già presenti'))
    .addBooleanOption((o) => o.setName('tutte').setDescription('Includi anche i ruoli esclusi nel mapping (nessuno al momento)')),
].map((c) => c.toJSON());

let running = false;

const chunk = (lines) => {
  const text = lines.join('\n');
  return text.length > 1900 ? `${text.slice(0, 1890)}\n…` : text;
};

async function onInteraction(i) {
  if (!i.isChatInputCommand() || i.commandName !== 'icone-ruoli') return;
  if (i.user.id !== i.guild.ownerId) {
    return i.reply({ content: 'Solo il proprietario del server può usare questo comando.', flags: MessageFlags.Ephemeral });
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    if (!i.guild.features.includes('ROLE_ICONS')) {
      return await i.editReply('Il server non ha le icone dei ruoli (servono i boost del livello 2).');
    }
    const mapping = loadMapping();
    const problems = validateMapping(mapping, templateRoles.map((r) => r.key));
    if (problems.length) return await i.editReply(chunk(['File icone non validi:', ...problems]));

    await i.guild.roles.fetch();
    const R = roleMap(i.guild);
    const plan = planRoleIcons(mapping, R, i.guild.members.me.roles.highest.position, {
      force: i.options.getBoolean('sovrascrivi') ?? false,
      includeDisabled: i.options.getBoolean('tutte') ?? false,
    });
    const todo = plan.filter((s) => s.action === 'apply').length;

    if ((i.options.getString('azione') ?? 'preview') !== 'apply') {
      return await i.editReply(chunk([
        `**Anteprima**: ${todo} icone da applicare, nessuna modifica fatta.`,
        ...plan.map((s) => `${s.action === 'apply' ? '✅' : '⏭️'} ${s.roleName} → ${s.character} (${LABEL[s.action]})`),
        '', 'Per applicarle: `/icone-ruoli azione:applica`.',
      ]));
    }
    if (running) return await i.editReply('Sto già applicando le icone, aspetta che finisca.');
    running = true;
    await i.editReply(`Applico ${todo} icone, una ogni pochi secondi (circa ${Math.ceil(todo * 2.5 / 60)} min). Colori e nomi non cambiano.`);
    let results;
    try {
      results = await applyPlan(plan, R);
    } finally {
      running = false;
    }
    const { applied, failed, skipped } = summarize(results);
    await i.editReply(chunk([
      `Fatto: ${applied} icone applicate, ${failed} errori, ${skipped} saltate.`,
      ...results.filter((r) => r.ok === false).map((r) => `❌ ${r.roleName}: ${r.error}`),
    ]));
  } catch (err) {
    running = false;
    console.error('icone-ruoli', err.message);
    await i.editReply(`Non riuscito: ${err.message}`).catch(() => {});
  }
}

module.exports = { commands, onInteraction };
