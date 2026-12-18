/**
 * 声明式插件解释器（零代码插件的运行时半边，契约见 src/shared/declarative.js）。
 * registry.load() 在没有 entry 时回落到这里：把 plugin.json 的声明映射成一个
 * 普通插件模块（planInstall → effects），effects 引擎与安装/升级/卸载/doctor
 * 全链路不变 —— 声明式只是换了个"前端"，不写一行 JS。
 */

import fs from 'node:fs';
import path from 'node:path';
import { DECLARATIVE_HOOK_HOSTS, PLUGIN_DIR_TOKEN } from '../shared/declarative.js';
import { readSkillMeta } from './foreign.js';
import { sanitizeName } from './skills.js';
import { promptTargets } from './prompts.js';

/** 剥掉 .md 的 YAML frontmatter（提示词文件 frontmatter 可省，正文即内容）。 */
function stripFrontmatter(text) {
  const t = String(text || '');
  const m = t.match(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return (m ? t.slice(m[0].length) : t).trim();
}

export function declarativeModule(manifest, dir) {
  return {
    defaults: {},
    declarative: true, // 标记：编辑器等 UI 据此提示「这是零代码插件，改 plugin.json 而非 main.js」

    async planInstall({ host, scope }) {
      const effects = [];

      for (const h of manifest.hooks || []) {
        if (h.host !== host) continue;
        effects.push({
          type: DECLARATIVE_HOOK_HOSTS[h.host],
          event: h.event,
          matcher: h.matcher || '',
          timeout: h.timeout,
          scope,
          command: String(h.command).split(PLUGIN_DIR_TOKEN).join(dir),
        });
      }

      // 技能：skillHosts 缺省 = 跟随本次安装的宿主；一个（插件,宿主,范围）记录只
      // 携带属于该宿主的效果（effectKey 以 type:host:name 去重，升级差分才精确）。
      const skillTargets = Array.isArray(manifest.skillHosts) && manifest.skillHosts.length ? manifest.skillHosts : [host];
      if (skillTargets.includes(host)) {
        for (const s of manifest.skills || []) {
          const srcDir = path.join(dir, s);
          const name = sanitizeName(readSkillMeta(srcDir).name || path.basename(srcDir));
          if (!name) continue;
          effects.push({ type: 'skill-dir', name, srcDir, host, scope });
        }
      }

      for (const p of manifest.prompts || []) {
        if (!promptTargets(p.kind).some((t) => t.host === host && t.scope === scope)) continue;
        let body = '';
        try { body = stripFrontmatter(fs.readFileSync(path.join(dir, p.file), 'utf8')); } catch { continue; }
        if (!body) continue;
        effects.push({ type: 'prompt-lib', name: p.name, kind: p.kind, description: p.description || '', body, host, scope });
      }

      if (manifest.instructions) effects.push({ type: 'instructions', text: manifest.instructions });

      if (!effects.length) {
        const hookHosts = [...new Set((manifest.hooks || []).map((h) => h.host))];
        const where = [...new Set([...hookHosts, ...skillTargets])].join(' / ') || '（无）';
        return { blocked: `声明式插件在 ${host}/${scope} 无可生效点位（声明面向：${where}）` };
      }
      return { effects };
    },
  };
}
