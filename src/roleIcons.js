// Role icons (Boost level 2: the guild has the ROLE_ICONS feature).
// assets/role-icons/mapping.json maps a template role key -> PNG file (256x256, < 256 KB) of the character.
// Pure plan/validation helpers live here so they can be tested without Discord.
// Applying an icon only changes `icon`: never colour, name or permissions, and never deletes anything.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ICON_DIR = path.join(__dirname, '..', 'assets', 'role-icons');
const MAX_BYTES = 256 * 1024; // Discord limit for role icons
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const PAUSE_MS = 2500; // between two role edits: well under the rate limit, 27 roles ~ 1 minute

function loadMapping(dir = ICON_DIR) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'mapping.json'), 'utf8'));
}

// Icons are stored as base64 text (`x.png.b64`): the publishing tools only carry text. Raw PNGs also work.
function readIcon(file, dir = ICON_DIR) {
  const full = path.join(dir, file);
  const raw = fs.readFileSync(full);
  return file.endsWith('.b64') ? Buffer.from(raw.toString('utf8').trim(), 'base64') : raw;
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Returns a list of problems (empty = ok). Also checks that every mapped key exists in the template.
function validateMapping(mapping, templateKeys, dir = ICON_DIR) {
  const problems = [];
  const seen = new Set();
  for (const m of mapping) {
    if (!templateKeys.includes(m.key)) problems.push(`${m.key}: ruolo non presente nel template`);
    if (seen.has(m.key)) problems.push(`${m.key}: duplicato`);
    seen.add(m.key);
    const file = path.join(dir, m.file);
    if (!fs.existsSync(file)) { problems.push(`${m.key}: file ${m.file} mancante`); continue; }
    const buf = readIcon(m.file, dir);
    if (m.sha256 && sha256(buf) !== m.sha256) problems.push(`${m.key}: hash diverso dal mapping (file corrotto)`);
    if (buf.length > MAX_BYTES) problems.push(`${m.key}: ${buf.length} byte, oltre il limite di ${MAX_BYTES}`);
    if (!buf.subarray(0, 8).equals(PNG_MAGIC)) problems.push(`${m.key}: non è un PNG`);
  }
  return problems;
}

// Decide what to do for each mapped role. `roles` = { key: Role|undefined } (template role found in the guild).
// action: 'apply' | 'skip-disabled' | 'skip-missing' | 'skip-has-icon' | 'skip-locked'
function planRoleIcons(mapping, roles, botPosition, { force = false, includeDisabled = false } = {}) {
  return mapping.map((m) => {
    const role = roles[m.key];
    let action = 'apply';
    if (!role) action = 'skip-missing';
    else if (m.apply === false && !includeDisabled) action = 'skip-disabled';
    else if (role.managed || role.position >= botPosition) action = 'skip-locked';
    else if ((role.icon || role.unicodeEmoji) && !force) action = 'skip-has-icon';
    return { key: m.key, file: m.file, character: m.character, roleName: role?.name ?? m.role, action };
  });
}

const LABEL = {
  apply: 'da applicare',
  'skip-disabled': 'esclusa (vedi mapping.json)',
  'skip-missing': 'ruolo non trovato: lancia prima /add-tools',
  'skip-has-icon': 'ha già un\'icona (usa sovrascrivi per cambiarla)',
  'skip-locked': 'sopra il bot o gestito: non modificabile',
};

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

// Applies the plan. Only `role.edit({ icon })`: colour, name, permissions and position are untouched.
async function applyPlan(plan, roles, dir = ICON_DIR, { pause = PAUSE_MS, onStep } = {}) {
  const results = [];
  for (const step of plan) {
    if (step.action !== 'apply') { results.push({ ...step, ok: null }); continue; }
    try {
      const buf = readIcon(step.file, dir);
      await roles[step.key].edit({ icon: buf, reason: 'Icone personaggi (SoulBot)' });
      results.push({ ...step, ok: true });
    } catch (err) {
      results.push({ ...step, ok: false, error: String(err.message || err).slice(0, 120) });
      if (err?.status === 403 || err?.code === 50001 || err?.code === 50013) break; // no permission: stop, don't hammer
    }
    onStep?.(results.length, plan.length);
    await sleep(pause);
  }
  return results;
}

function summarize(results) {
  const count = (f) => results.filter(f).length;
  return {
    applied: count((r) => r.ok === true),
    failed: count((r) => r.ok === false),
    skipped: count((r) => r.ok === null),
  };
}

module.exports = {
  ICON_DIR, MAX_BYTES, PAUSE_MS, LABEL, readIcon, sha256, loadMapping, validateMapping, planRoleIcons, applyPlan, summarize,
};
