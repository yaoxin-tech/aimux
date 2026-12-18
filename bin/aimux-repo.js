#!/usr/bin/env node
/**
 * aimux-repo — aimux 插件仓库维护工具（发布侧）。
 *
 * 角色分离：aimux 客户端（CLI + 面板）面向插件*使用者*（安装/升级/卸载）；
 * 本工具面向仓库*维护者*（把插件目录打包成可发布的静态仓库）。两者共用同一份
 * 契约代码（validateManifest / validateIndex / zip / minClient 推导），保证
 * 生产者产出的仓库与消费者的读取规则永远不漂移。
 *
 * SOP: docs/publishing.md
 */
import { buildRepo } from '../src/publisher/build.js';

const HELP = `aimux-repo — aimux 插件仓库维护工具（发布侧）

仓库维护者用本工具打包发布；插件用户请用 aimux 客户端（aimux repo add / install）。

命令
  aimux-repo build <dir> [--out dir] [--name 名] [--channel beta]
      扫描插件目录（单插件目录，或含多个插件子目录的父目录）→ 校验 manifest →
      生成 STORED zip → sha256 → 合并生成 index.json → 清理过期 zip。
      产物是整个输出目录，原样上传任意静态托管（GitHub Pages / 内网 nginx /
      对象存储）即可被 aimux repo add 使用。
      --channel 构建灰度渠道版（写进已有条目的 channels.<渠道>，要求该插件
      已构建过基础版本）。
      --min-client 0.7.0  客户端版本要求：打包前写回每个插件的 plugin.json
      （engines.aimux = ">=X"），再推导进 index——不用手改清单文件。
      --notes "要点1；要点2"  版本更新信息（；分隔），写进 index 条目，
      用户升级时可见。

完整发布 SOP 见 docs/publishing.md。
`;

/** 轻量 flag 解析：--key value / --key=value / --flag */
function parseFlags(argv) {
  const f = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const eq = k.indexOf('=');
      if (eq >= 0) f[k.slice(0, eq)] = k.slice(eq + 1);
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) f[k] = argv[++i];
      else f[k] = true;
    } else f._.push(a);
  }
  return f;
}

const args = process.argv.slice(2);
const cmd = args[0];

if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') {
  process.stdout.write(HELP);
  process.exit(0);
}

if (cmd === 'build') {
  const f = parseFlags(args.slice(1));
  const dir = f._[0];
  if (!dir) {
    process.stderr.write('usage: aimux-repo build <dir> [--out dir] [--name 名] [--channel beta]\n');
    process.exit(2);
  }
  const r = buildRepo({
    srcDir: dir, outDir: f.out || '', name: f.name || '', channel: f.channel || '',
    minClient: typeof f['min-client'] === 'string' ? f['min-client'] : '',
    notes: typeof f.notes === 'string' ? f.notes.split(/[;；]/) : [],
  });
  for (const s of r.stamped || []) process.stdout.write(`[写回 plugin.json] ${s}\n`);
  for (const b of r.built || []) process.stdout.write(`[zip] ${b.id}@${b.version} -> plugins/${b.file}（sha256 ${String(b.sha256).slice(0, 12)}…）\n`);
  for (const x of r.pruned || []) process.stdout.write(`[清理] 过期包 ${x}\n`);
  for (const p of r.problems || []) process.stderr.write(`[fail] ${p}\n`);
  if (r.error && !(r.built || []).length) {
    process.stderr.write(`[fail] ${r.error}\n`);
    process.exit(1);
  }
  process.stdout.write(`[ok] ${r.indexPath}（共 ${r.count} 个插件）——整个目录上传静态托管即可，见 docs/publishing.md\n`);
  process.exit(r.ok ? 0 : 1);
}

process.stderr.write(`unknown command: ${cmd}\n\n${HELP}`);
process.exit(2);
