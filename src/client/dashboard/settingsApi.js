import path from 'node:path';
import { listNamedProfiles } from '../profile.js';
import { CLIENT_VERSION, updateSourceOf, selfUpdateCommand, installMethodOf, isNewer, readBundledReleaseNotes } from '../lib/selfUpdate.js';
import { normalizeRetentionDays } from '../log.js';

/**
 * Read-only settings/profile view model for the Vue dashboard. It only reads
 * in-memory config + local profile files; it never polls, installs, or writes.
 */
export function buildDashboardSettings({ store, clientConfig, port, projectDir, registry, db, selfUpdate = {}, installMethod = installMethodOf() }) {
  const isDesktop = installMethod === 'desktop';
  const src = updateSourceOf(clientConfig);
  const hasUpdate = !isDesktop && Boolean(selfUpdate.latest && isNewer(selfUpdate.latest, CLIENT_VERSION));
  const records = db?.list?.() || [];
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    meta: {
      version: CLIENT_VERSION,
      port: port || 4783,
      home: store.home,
      configFile: path.join(store.home, 'config.json'),
      projectDir: projectDir || process.cwd(),
    },
    dashboard: {
      enabled: clientConfig.dashboard?.enabled !== false,
      host: clientConfig.dashboard?.host || '127.0.0.1',
      configuredPort: clientConfig.dashboard?.port || 4783,
      openOnStart: clientConfig.dashboard?.openOnStart !== false,
    },
    updates: {
      installMethod,
      registryUrl: isDesktop ? '' : src.base,
      channel: isDesktop ? '' : src.tag,
      officialRepo: clientConfig.updates?.officialRepo || '',
      pluginsAutoUpdate: Array.isArray(clientConfig.updates?.pluginsAutoUpdate) ? clientConfig.updates.pluginsAutoUpdate : [],
      latest: hasUpdate ? selfUpdate.latest : null,
      notes: hasUpdate && Array.isArray(selfUpdate.notes) ? selfUpdate.notes : [],
      canRun: installMethod === 'npm',
      command: selfUpdateCommand(clientConfig, installMethod),
    },
    plugins: registry.list().map((p) => ({ id: p.id, name: p.name || p.id, source: p.source || 'user' })),
    profiles: listNamedProfiles(store.home),
    logs: {
      retentionDays: normalizeRetentionDays(clientConfig.logs?.retentionDays),
    },
    safety: {
      enabledRecords: records.filter((r) => r.enabled !== false).length,
      disabledRecords: records.filter((r) => r.enabled === false).length,
    },
    releaseNotes: readBundledReleaseNotes(CLIENT_VERSION),
  };
}
