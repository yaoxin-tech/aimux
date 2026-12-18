/**
 * git 同步调用（零依赖约定下复用系统 git）。repos（插件仓库克隆）与 skills
 * （SKILL.md 直装）共用——git 不可用时的报错口径也只有一份。
 */
import { spawnSync } from 'node:child_process';

export function gitSync(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 120000 });
  if (r.error) throw new Error(r.error.code === 'ENOENT' ? '未找到 git（git 仓库需要本机安装 git）' : String(r.error.message));
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${(r.stderr || '').trim().slice(0, 300)}`);
}

/** gh:owner/repo 语法糖 → GitHub 地址（与 repos.js 的 normalizeRepoUrl 同规则）。 */
export function normalizeGh(url) {
  const m = String(url || '').trim().match(/^gh:([\w.-]+\/[\w.-]+)$/i);
  return m ? `https://github.com/${m[1]}.git` : String(url || '').trim();
}

/** 是否为 git 来源（gh: / github 仓库页 / .git 结尾 / git@）。 */
export function isGitish(url) {
  const s = String(url || '').trim();
  return /^gh:[\w.-]+\/[\w.-]+$/i.test(s)
    || /^https?:\/\/github\.com\/[\w.-]+\/[\w.-]+?\/?$/i.test(s)
    || /\.git$/i.test(s) || /^git@/.test(s);
}
