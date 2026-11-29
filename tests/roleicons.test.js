const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { roles } = require('../src/template');
const {
  ICON_DIR, MAX_BYTES, readIcon, sha256, loadMapping, validateMapping, planRoleIcons, applyPlan, summarize,
} = require('../src/roleIcons');
const feature = require('../src/features/roleicons');
const { planRolePositions } = require('../src/roleSetup');
const { commands: allCommands } = require('../src/features');

const mapping = loadMapping();
const keys = roles.map((r) => r.key);

test('il mapping è valido: file PNG, sotto 256 KB, chiavi del template', () => {
  assert.deepEqual(validateMapping(mapping, keys), []);
  assert.equal(mapping.length, 27);
});

test('ogni icona è un PNG quadrato 256x256', () => {
  for (const m of mapping) {
    const buf = readIcon(m.file);
    assert.equal(sha256(buf), m.sha256, `${m.file} sha256`);
    assert.ok(buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])));
    assert.ok(buf.length <= MAX_BYTES, m.file);
    assert.equal(buf.readUInt32BE(16), 256, `${m.file} width`);
    assert.equal(buf.readUInt32BE(20), 256, `${m.file} height`);
  }
});

test('niente rank, eroi o ruoli di altre feature nel mapping, personaggi tutti diversi', () => {
  const ranks = roles.filter((r) => r.group === 'rank' || r.group === 'region').map((r) => r.key);
  assert.ok(mapping.every((m) => !ranks.includes(m.key)));
  assert.equal(new Set(mapping.map((m) => m.character)).size, mapping.length);
  assert.ok(mapping.every((m) => m.sourceImage.startsWith('https://') && m.sourcePage.startsWith('https://')));
});

test('validateMapping segnala file mancanti, duplicati e chiavi sconosciute', () => {
  const bad = [{ key: 'owner', file: 'nope.png' }, { key: 'owner', file: 'owner.png' }, { key: 'zzz', file: 'owner.png' }];
  const problems = validateMapping(bad, keys);
  assert.ok(problems.some((p) => p.includes('mancante')));
  assert.ok(problems.some((p) => p.includes('duplicato')));
  assert.ok(problems.some((p) => p.includes('non presente')));
});

const fakeRole = (name, extra = {}) => ({ name, position: 5, managed: false, icon: null, edits: [], async edit(o) { this.edits.push(o); return this; }, ...extra });

test('il piano salta ruoli mancanti, esclusi, con icona, sopra il bot', () => {
  const small = [
    { key: 'a', file: 'a.png', role: 'A', character: 'x' },
    { key: 'b', file: 'b.png', role: 'B', character: 'y', apply: false },
    { key: 'c', file: 'c.png', role: 'C', character: 'z' },
    { key: 'd', file: 'd.png', role: 'D', character: 'w' },
    { key: 'e', file: 'e.png', role: 'E', character: 'v' },
    { key: 'f', file: 'f.png', role: 'F', character: 'u' },
  ];
  const R = { a: fakeRole('A'), b: fakeRole('B'), c: fakeRole('C', { icon: 'hash' }), d: fakeRole('D', { position: 50 }), e: fakeRole('E', { managed: true }) };
  const actions = (opts) => Object.fromEntries(planRoleIcons(small, R, 40, opts).map((s) => [s.key, s.action]));
  assert.deepEqual(actions({}), {
    a: 'apply', b: 'skip-disabled', c: 'skip-has-icon', d: 'skip-locked', e: 'skip-locked', f: 'skip-missing',
  });
  const forced = actions({ force: true, includeDisabled: true });
  assert.equal(forced.b, 'apply');
  assert.equal(forced.c, 'apply');
  assert.equal(forced.d, 'skip-locked');
});

test('applicare cambia solo l\'icona: mai colore, nome, permessi, posizione', async () => {
  const R = {};
  for (const m of mapping) R[m.key] = fakeRole(m.role);
  const plan = planRoleIcons(mapping, R, 100, {});
  const results = await applyPlan(plan, R, ICON_DIR, { pause: 0 });
  const { applied, failed } = summarize(results);
  assert.equal(failed, 0);
  assert.equal(applied, mapping.length);
  for (const m of mapping) {
    for (const e of R[m.key].edits) {
      assert.deepEqual(Object.keys(e).sort(), ['icon', 'reason']);
      assert.ok(Buffer.isBuffer(e.icon));
    }
  }
  assert.equal(R.player.edits.length, 1); // Egoisti: ora inclusa
});

test('un errore di permessi ferma il giro, un altro errore no', async () => {
  const small = [{ key: 'owner', file: 'owner.png.b64' }, { key: 'admin', file: 'admin.png.b64' }, { key: 'mod', file: 'mod.png.b64' }];
  const mk = (err) => ({ ...fakeRole('x'), async edit() { throw err; } });
  const stop = { owner: mk(Object.assign(new Error('Missing Permissions'), { code: 50013 })), admin: fakeRole('a'), mod: fakeRole('m') };
  const r1 = await applyPlan(planRoleIcons(small, stop, 100, {}), stop, ICON_DIR, { pause: 0 });
  assert.equal(r1.length, 1);
  const go = { owner: mk(new Error('boom')), admin: fakeRole('a'), mod: fakeRole('m') };
  const r2 = await applyPlan(planRoleIcons(small, go, 100, {}), go, ICON_DIR, { pause: 0 });
  assert.equal(summarize(r2).applied, 2);
  assert.equal(summarize(r2).failed, 1);
});

test('il comando /icone-ruoli è registrato, solo admin, anteprima di default', () => {
  const cmd = feature.commands[0];
  assert.equal(cmd.name, 'icone-ruoli');
  assert.equal(BigInt(cmd.default_member_permissions), 8n);
  assert.ok(allCommands.some((c) => c.name === 'icone-ruoli'));
  const azione = cmd.options.find((o) => o.name === 'azione');
  assert.ok(!azione.required);
  assert.deepEqual(azione.choices.map((c) => c.value), ['preview', 'apply']);
});

test('nessun segreto nei file nuovi', () => {
  for (const f of ['../src/roleIcons.js', '../src/features/roleicons.js']) {
    const text = fs.readFileSync(path.join(__dirname, f), 'utf8');
    assert.equal(/DISCORD_TOKEN|process\.env/.test(text), false, f);
  }
});

test('un hash diverso (file corrotto) viene segnalato', () => {
  const bad = [{ ...mapping[0], sha256: '0'.repeat(64) }];
  assert.ok(validateMapping(bad, keys).some((p) => p.includes('hash')));
});

test('Egoisti, Scouter e Hunters hanno l\'icona accesa nel mapping', () => {
  for (const k of ['player', 'live', 'lfg']) assert.notEqual(mapping.find((m) => m.key === k).apply, false, k);
  assert.ok(mapping.every((m) => m.apply !== false));
});

test('ordine ruoli: Scouter, Hunters, Egoisti stanno sotto livelli, Dominio Espanso e interessi', () => {
  const order = roles.map((r) => r.key);
  const low = ['live', 'lfg', 'player'];
  const high = roles.filter((r) => r.level || r.group === 'interest' || r.key === 'domain').map((r) => r.key);
  for (const h of high) for (const l of low) assert.ok(order.indexOf(h) < order.indexOf(l), `${h} sopra ${l}`);
  assert.deepEqual(order.slice(-3), low);
  // le icone per rank e staff restano sopra
  for (const k of ['owner', 'admin', 'mod', 'streamer', 'eternus', 'muted']) assert.ok(order.indexOf(k) < order.indexOf('lvl_genin'), k);
});

test('/add-tools: le posizioni pianificate mettono Egoisti sotto tutti gli altri ruoli del template', () => {
  const byKey = Object.fromEntries(roles.map((r, i) => [r.key, { id: r.key, managed: false, position: i + 1 }]));
  const planned = planRolePositions(roles.map((r) => r.key), byKey, 100);
  const pos = Object.fromEntries(planned.map((p) => [p.role, p.position]));
  assert.equal(planned.length, roles.length);
  assert.equal(new Set(planned.map((p) => p.position)).size, roles.length);
  assert.equal(Math.min(...Object.values(pos)), pos.player);
  assert.ok(pos.lvl_kage > pos.live && pos.anime_jjk > pos.lfg && pos.domain > pos.player);
  assert.ok(pos.owner > pos.lvl_genin && pos.eternus > pos.lvl_genin);
});
