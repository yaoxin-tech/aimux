import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNTIME_DIRS = ['bin', 'src', 'plugins', 'examples'];
const RUNTIME_FILES = ['package.json', 'README.md', 'CHANGELOG.md', 'LICENSE'];

/**
 * Stage the Node runtime + built SPA into src-tauri/resources/aimux so the
 * desktop installer works without a globally installed `aimux` package.
 * The staged package.json pins `"type": "module"` because Tauri's resource
 * directory sits outside any parent Node package scope.
 */
export function stageDesktopResources({ rootDir = ROOT, outDir } = {}) {
  const target = outDir || path.join(rootDir, 'src-tauri', 'resources', 'aimux');
  const distIndex = path.join(rootDir, 'ui', 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    throw new Error('ui/dist/index.html 不存在，请先运行 npm run build');
  }

  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });

  for (const dir of RUNTIME_DIRS) {
    const src = path.join(rootDir, dir);
    if (!fs.existsSync(src)) throw new Error(`缺少运行时目录：${src}`);
    fs.cpSync(src, path.join(target, dir), {
      recursive: true,
      filter: (entry) => !entry.endsWith('.test.js') && !entry.endsWith('.test.mjs'),
    });
  }

  for (const file of RUNTIME_FILES) {
    const src = path.join(rootDir, file);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(target, file));
  }

  fs.cpSync(path.join(rootDir, 'ui', 'dist'), path.join(target, 'ui', 'dist'), { recursive: true });

  // Re-write package.json with only runtime metadata (no devDependencies/scripts).
  // Keep `repository` (and explicit manifest override) so the installed desktop
  // app can still derive its default GitHub Releases update manifest URL.
  const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const runtimePkg = {
    name: rootPkg.name,
    version: rootPkg.version,
    private: true,
    type: 'module',
    bin: rootPkg.bin,
    engines: rootPkg.engines,
    ...(rootPkg.repository ? { repository: rootPkg.repository } : {}),
    ...(rootPkg.aimux?.desktopManifestUrl
      ? { aimux: { desktopManifestUrl: rootPkg.aimux.desktopManifestUrl } }
      : {}),
  };
  fs.writeFileSync(path.join(target, 'package.json'), `${JSON.stringify(runtimePkg, null, 2)}\n`, 'utf8');
  return target;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = stageDesktopResources();
  process.stdout.write(`[ok] desktop resources staged at ${path.relative(ROOT, target)}\n`);
}
