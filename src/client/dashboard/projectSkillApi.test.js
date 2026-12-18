import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildProjectSkillProjects, buildProjectSkillStatus } from './projectSkillApi.js';

test('project skill read models merge roots, respect ignores, and report target states', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-pskills-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const projA = path.join(home, 'proj-a');
  const projB = path.join(home, 'proj-b');
  fs.mkdirSync(path.join(projA, '.git'), { recursive: true });
  fs.mkdirSync(path.join(projA, 'src'), { recursive: true });
  fs.mkdirSync(path.join(projA, '.aimux', 'skills', 'demo-skill'), { recursive: true });
  fs.writeFileSync(path.join(projA, '.aimux', 'skills', 'demo-skill', 'SKILL.md'), '---\nname: demo-skill\ndescription: demo\n---\n# Demo\n');
  fs.mkdirSync(path.join(projB, '.git'), { recursive: true });
  fs.writeFileSync(path.join(home, 'project-ignores.json'), JSON.stringify({ ignores: [projB] }));
  fs.writeFileSync(path.join(home, 'pskills-projects.json'), JSON.stringify({ projects: [projA, projB] }));

  const records = [
    { plugin: 'token-saver', cwd: path.join(home, 'ignored-cmd') },
    { plugin: 'flow-runner', cwd: path.join(projA, 'src') },
  ];
  const store = {
    home,
    readAll: async () => records,
  };
  const list = await buildProjectSkillProjects({ store, projectDir: projA });
  assert.deepEqual(list.projects.map((p) => p.dir), [projA]);
  assert.deepEqual(list.projects[0].sources, ['启动目录', '技能/手动', '会话/记录']);

  const status = buildProjectSkillStatus({ project: projA });
  assert.equal(status.ok, true);
  assert.equal(status.skills.length, 1);
  assert.equal(status.skills[0].name, 'demo-skill');
  assert.equal(status.skills[0].targets['claude-code'], 'none');
  assert.equal(fs.existsSync(path.join(projA, '.claude')), false);
});
