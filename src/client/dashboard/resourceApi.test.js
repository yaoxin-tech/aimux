import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildResourceLibrary } from './resourceApi.js';

test('buildResourceLibrary returns independent library sections and deploy targets', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-resources-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const result = buildResourceLibrary({
    store: { home },
    registry: { list: () => [] },
  });

  assert.equal(result.ok, true);
  assert.equal(result.projectDir, process.cwd());
  assert.ok(result.skills.hosts.includes('claude-code'));
  assert.deepEqual(result.skills.library, []);
  assert.deepEqual(result.mcp.library, []);
  assert.ok(result.mcp.hosts.includes('claude-code'));
  assert.ok(result.prompts.targets.rule.some((target) => target.host === 'claude-code' && target.scope === 'user'));
  assert.ok(result.prompts.targets.rule.some((target) => target.host === 'cursor' && target.scope === 'project'));
  assert.ok(result.prompts.targets.command.some((target) => target.host === 'claude-code'));
});

test('buildResourceLibrary classifies builtin, plugin, and custom skills', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-skills-origin-'));
  const pluginDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-plugin-skills-'));
  t.after(() => {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(pluginDir, { recursive: true, force: true });
  });
  const registry = { list: () => [{ id: 'demo-plugin', dir: pluginDir }] };
  const writeSkill = (dir, name, desc) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${name}\n`);
  };

  // Collect the built-in template skill into the library.
  const initial = buildResourceLibrary({ store: { home }, registry });
  const builtinDiscover = initial.skills.discover.find((s) => s.name === 'aimux-token-saver');
  assert.equal(builtinDiscover?.origin, 'builtin');
  writeSkill(path.join(home, 'skills', 'aimux-token-saver'), 'aimux-token-saver', '内置模板');

  // A skill shipped by a registered plugin and collected into the library,
  // plus one still waiting in discover.
  writeSkill(path.join(pluginDir, 'skills', 'plugin-helper'), 'plugin-helper', '插件随带');
  writeSkill(path.join(home, 'skills', 'plugin-helper'), 'plugin-helper', '插件随带');
  writeSkill(path.join(pluginDir, 'skills', 'plugin-uncollected'), 'plugin-uncollected', '未收录插件技能');
  // A user-created custom skill.
  writeSkill(path.join(home, 'skills', 'my-custom-skill'), 'my-custom-skill', '自定义技能');

  const result = buildResourceLibrary({ store: { home }, registry });
  const byName = Object.fromEntries(result.skills.library.map((s) => [s.name, s]));
  assert.equal(byName['aimux-token-saver'].origin, 'builtin');
  assert.equal(byName['plugin-helper'].origin, 'plugin');
  assert.equal(byName['plugin-helper'].sourcePlugin, 'demo-plugin');
  assert.equal(byName['my-custom-skill'].origin, 'custom');
  assert.equal(byName['my-custom-skill'].sourcePlugin, undefined);
  assert.ok(!result.skills.discover.some((s) => s.name === 'aimux-token-saver'));
  assert.ok(!result.skills.discover.some((s) => s.name === 'plugin-helper'));
  assert.equal(result.skills.discover.find((s) => s.name === 'plugin-uncollected')?.origin, 'plugin');
});
