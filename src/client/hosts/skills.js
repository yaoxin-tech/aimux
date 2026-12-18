/**
 * Skill-steering effect for hosts that can load agent skills/rules but whose
 * hooks cannot rewrite tool OUTPUT (verified: Cursor postToolUse returns only
 * additional_context; Kimi hook output is permission/message only). The skill
 * teaches the agent to wrap verbose commands with `aimux wrap`, which is where
 * compression actually happens. (Cursor's PreToolUse CAN rewrite the command
 * itself — the cursorAuto mode ships that as a cursor-hook effect; the skill
 * stays for the commands hooks deliberately skip.)
 *
 *   cursor:     user-level skill at ~/.cursor/skills/aimux-token-saver/SKILL.md
 *   atlasbuddy: user-level skill at ~/.atlas/skills/<name>/SKILL.md (scanned by
 *               default — no config registration needed)
 *   kimi:       skill under $AIMUX_HOME/kimi/skills/, registered via
 *               extra_skill_dirs in ~/.kimi-code/config.toml
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const TEMPLATE_SKILLS_DIR = path.join(PACKAGE_ROOT, 'src', 'client', 'hosts', 'zcode', 'plugin-template', 'skills');
const DEFAULT_SKILL = 'aimux-token-saver';

/** Skill name carried by the effect (older records imply the token-saver one). */
function skillOf(effect) {
  return effect.skill || DEFAULT_SKILL;
}

function renderSkillText(skillName) {
  const template = path.join(TEMPLATE_SKILLS_DIR, skillName, 'SKILL.md');
  if (!fs.existsSync(template)) throw new Error(`技能模板不存在: ${skillName}`);
  const base = `"${process.execPath}" "${path.join(PACKAGE_ROOT, 'bin', 'aimux.js')}"`;
  // Replace the longer placeholder first: __AIMUX_WRAP__ contains __AIMUX__.
  return fs.readFileSync(template, 'utf8')
    .split('__AIMUX_WRAP__').join(`${base} wrap`)
    .split('__AIMUX__').join(base);
}

function renderSkill(dstDir, skillName) {
  fs.mkdirSync(dstDir, { recursive: true });
  fs.writeFileSync(path.join(dstDir, 'SKILL.md'), renderSkillText(skillName));
}

function cursorSkillDir(skillName) {
  return path.join(os.homedir(), '.cursor', 'skills', skillName);
}

/** AtlasBuddy scans ~/.atlas/skills/<name>/SKILL.md by default — no config edit needed. */
function atlasSkillDir(skillName) {
  return path.join(os.homedir(), '.atlas', 'skills', skillName);
}

/** Trae CN scans ~/.trae-cn/skills/<name>/SKILL.md (user skill dir, verified on this machine). */
function traeSkillDir(skillName) {
  return path.join(os.homedir(), '.trae-cn', 'skills', skillName);
}

export function kimiConfigPath() {
  return path.join(os.homedir(), '.kimi-code', 'config.toml');
}

export function kimiSkillsBase(home) {
  return path.join(home, 'kimi', 'skills');
}

/** Add base dir to extra_skill_dirs in kimi's config.toml (backup first). */
export function kimiConfigAdd(base) {
  const file = kimiConfigPath();
  if (!fs.existsSync(file)) return { ok: false, error: `未找到 kimi 配置: ${file}` };
  const text = fs.readFileSync(file, 'utf8');
  const entry = `'${base}'`; // TOML literal string: no escaping, backslashes stay literal
  if (text.includes(base)) return { ok: true, file, unchanged: true };
  fs.copyFileSync(file, `${file}.aimux-bak-${Date.now()}`);
  const re = /^extra_skill_dirs\s*=\s*\[(.*)\]\s*$/m;
  let next;
  if (re.test(text)) {
    next = text.replace(re, (m, inner) => {
      const items = inner.split(',').map((s) => s.trim()).filter(Boolean);
      return `extra_skill_dirs = [${[...items, entry].join(', ')}]`;
    });
  } else {
    const idx = text.search(/^\[/m); // top-level keys must precede sections
    next = idx === -1
      ? `${text.trimEnd()}\nextra_skill_dirs = [${entry}]\n`
      : `${text.slice(0, idx)}extra_skill_dirs = [${entry}]\n\n${text.slice(idx)}`;
  }
  fs.writeFileSync(file, next);
  return { ok: true, file };
}

/** Remove base dir from extra_skill_dirs (backup first). */
export function kimiConfigRemove(base) {
  const file = kimiConfigPath();
  if (!fs.existsSync(file)) return { ok: true, note: 'kimi config 不存在，无需处理' };
  const text = fs.readFileSync(file, 'utf8');
  if (!text.includes(base)) return { ok: true, note: 'kimi config 中无相关条目' };
  fs.copyFileSync(file, `${file}.aimux-bak-${Date.now()}`);
  const re = /^extra_skill_dirs\s*=\s*\[(.*)\]\s*$/m;
  const next = text.replace(re, (m, inner) => {
    const items = inner.split(',').map((s) => s.trim()).filter(Boolean)
      .filter((s) => s !== `'${base}'` && s !== `"${base}"`);
    return `extra_skill_dirs = [${items.join(', ')}]`;
  });
  fs.writeFileSync(file, next);
  return { ok: true, file };
}

export function applySkillSteerEffect(effect, { home }) {
  try {
    const skill = skillOf(effect);
    if (effect.host === 'cursor') {
      renderSkill(cursorSkillDir(skill), skill);
      return { ok: true, note: `Cursor 用户级技能已安装（~/.cursor/skills/${skill}），重启 Cursor 后生效` };
    }
    if (effect.host === 'atlasbuddy') {
      renderSkill(atlasSkillDir(skill), skill);
      return { ok: true, note: `AtlasBuddy 技能已安装（~/.atlas/skills/${skill}），新会话生效` };
    }
    if (effect.host === 'trae') {
      renderSkill(traeSkillDir(skill), skill);
      return { ok: true, note: `Trae 用户级技能已安装（~/.trae-cn/skills/${skill}），重启 Trae 后生效` };
    }
    if (effect.host === 'kimi') {
      const base = kimiSkillsBase(home);
      renderSkill(path.join(base, skill), skill);
      const r = kimiConfigAdd(base);
      if (!r.ok) return r;
      return { ok: true, note: 'Kimi 技能目录已注册（config.toml → extra_skill_dirs），重启 kimi 后生效' };
    }
    return { ok: false, error: `unsupported skill-steer host: ${effect.host}` };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

export function removeSkillSteerEffect(effect, { home }) {
  try {
    const skill = skillOf(effect);
    if (effect.host === 'cursor') {
      fs.rmSync(cursorSkillDir(skill), { recursive: true, force: true });
      return { ok: true };
    }
    if (effect.host === 'atlasbuddy') {
      fs.rmSync(atlasSkillDir(skill), { recursive: true, force: true });
      return { ok: true };
    }
    if (effect.host === 'trae') {
      fs.rmSync(traeSkillDir(skill), { recursive: true, force: true });
      return { ok: true };
    }
    if (effect.host === 'kimi') {
      // Remove only this skill's dir — the base is shared with other skills
      // (plugin effects and library installs); unregister it once empty.
      const base = kimiSkillsBase(home);
      fs.rmSync(path.join(base, skill), { recursive: true, force: true });
      let rest = [];
      try { rest = fs.readdirSync(base).filter((f) => fs.existsSync(path.join(base, f, 'SKILL.md'))); } catch { rest = []; }
      if (rest.length) return { ok: true };
      const r = kimiConfigRemove(base);
      fs.rmSync(path.join(home, 'kimi'), { recursive: true, force: true });
      return r.ok ? { ok: true } : r;
    }
    return { ok: false, error: `unsupported skill-steer host: ${effect.host}` };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

export function skillSteerEffectPresent(effect, { home }) {
  const skill = skillOf(effect);
  // Content-compare against a fresh render: a skill installed before the
  // template changed is stale even though the file exists (doctor flags it;
  // disable+enable re-renders).
  let expected = null;
  try { expected = renderSkillText(skill); } catch { return false; }
  if (effect.host === 'cursor') {
    try { return fs.readFileSync(path.join(cursorSkillDir(skill), 'SKILL.md'), 'utf8') === expected; }
    catch { return false; }
  }
  if (effect.host === 'atlasbuddy') {
    try { return fs.readFileSync(path.join(atlasSkillDir(skill), 'SKILL.md'), 'utf8') === expected; }
    catch { return false; }
  }
  if (effect.host === 'trae') {
    try { return fs.readFileSync(path.join(traeSkillDir(skill), 'SKILL.md'), 'utf8') === expected; }
    catch { return false; }
  }
  if (effect.host === 'kimi') {
    const base = kimiSkillsBase(home);
    try {
      if (fs.readFileSync(path.join(base, skill, 'SKILL.md'), 'utf8') !== expected) return false;
      return fs.readFileSync(kimiConfigPath(), 'utf8').includes(base);
    } catch { return false; }
  }
  return false;
}
