import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildLineDiff, previewEffect } from './previewDiff.js';
import { applyHookEffect } from './hosts/claudeCode.js';

test('buildLineDiff emits unified add/del/context lines', () => {
  const lines = buildLineDiff('a\nb\nc\n', 'a\nx\nc\nd\n');
  assert.deepEqual(lines, [
    { kind: 'ctx', text: 'a' },
    { kind: 'del', text: 'b' },
    { kind: 'add', text: 'x' },
    { kind: 'ctx', text: 'c' },
    { kind: 'add', text: 'd' },
  ]);
});

test('previewEffect computes real JSON hook diff without writing to disk', (t) => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimux-diff-test-'));
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));
  const file = path.join(projectDir, '.claude', 'settings.json');
  const effect = { type: 'claude-hook', event: 'PostToolUse', matcher: 'Edit', command: 'node hook.js', scope: 'project' };

  const fresh = previewEffect(effect, { projectDir });
  assert.equal(fresh.action, 'create');
  assert.equal(fresh.file, file);
  assert.ok(fresh.added > 0);
  assert.equal(fs.existsSync(file), false, 'preview must never create the host config file');

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const before = `${JSON.stringify({ permissions: { allow: ['Bash(git:*)'] } }, null, 2)}\n`;
  fs.writeFileSync(file, before);
  const modify = previewEffect(effect, { projectDir });
  assert.equal(modify.action, 'modify');
  assert.ok(modify.lines.some((l) => l.kind === 'ctx' && l.text.includes('Bash(git:*)')));
  assert.ok(modify.lines.some((l) => l.kind === 'add' && l.text.includes('PostToolUse')));
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'preview must not modify existing config');

  applyHookEffect(effect, { projectDir });
  const after = previewEffect(effect, { projectDir });
  assert.equal(after.action, 'unchanged');
  assert.equal(after.lines.length, 0);
});
