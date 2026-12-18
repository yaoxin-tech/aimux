import { listRepos, listRepoPlugins, checkRepoUpdates } from '../repos.js';
import { listArchives } from '../importer.js';
import { listLibrary } from '../skills.js';
import { listPrompts } from '../prompts.js';
import { CLIENT_VERSION, updateSourceOf } from '../lib/selfUpdate.js';
import { satisfies } from '../lib/semver.js';

/**
 * Read-only marketplace/authoring model: repo indexes, per-plugin download /
 * update availability, local rollback archives, and library pickers for the
 * zero-code bundle wizard.
 */
export function buildPluginCatalog({ store, registry, db, clientConfig }) {
  const channel = updateSourceOf(clientConfig).tag;
  const repos = listRepos(store.home);
  const installedIds = new Set(db.list().map((row) => row.id));
  const updates = new Map(checkRepoUpdates(store.home, registry, { channel }).map((row) => [row.id, row]));

  const repoPlugins = listRepoPlugins(store.home, { channel }).map((entry) => {
    const local = registry.get(entry.id);
    const localVersion = local?.manifest?.version || null;
    const update = updates.get(entry.id) || null;
    const clientBlocked = Boolean(entry.minClient) && !satisfies(CLIENT_VERSION, `>=${entry.minClient}`);
    const state = clientBlocked
      ? 'blocked'
      : !localVersion
        ? 'available'
        : update
          ? 'update'
          : 'downloaded';
    return {
      id: entry.id,
      name: entry.name || entry.id,
      description: entry.description || '',
      version: entry.version || '',
      localVersion,
      bundled: local?.source === 'builtin' && !update,
      installed: installedIds.has(entry.id),
      repo: entry.repo,
      repoName: entry.repoName || entry.repo,
      official: Boolean(entry.official),
      author: entry.author || '',
      homepage: entry.homepage || '',
      minClient: entry.minClient || null,
      notes: Array.isArray(entry.notes) ? entry.notes : [],
      state,
      blockedReason: clientBlocked ? `需要 aimux ≥ ${entry.minClient}（当前 v${CLIENT_VERSION}）` : (update?.blocked ? `需要 aimux ≥ ${update.minClient}` : ''),
    };
  });

  const archives = {};
  for (const entry of registry.list()) {
    const list = listArchives(store.home, entry.id);
    if (list.length) archives[entry.id] = list[0].version;
  }

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    clientVersion: CLIENT_VERSION,
    channel,
    repos,
    repoPlugins,
    archives,
    skills: listLibrary(store.home).map((skill) => ({ name: skill.name, title: skill.title || skill.name })),
    prompts: listPrompts(store.home).map((prompt) => ({ name: prompt.name, kind: prompt.kind, description: prompt.description || '' })),
  };
}
