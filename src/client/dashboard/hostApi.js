import { scanForeign } from '../foreign.js';

/** Sanitize scanner internals before exposing third-party inventory to the UI. */
export function buildForeignInventory({ db, store }) {
  const items = scanForeign({ db, home: store.home }).map((item) => ({
    id: item.id,
    kind: item.kind,
    name: item.name,
    detail: item.detail || '',
    location: item.location || '',
    owned: Boolean(item.owned),
    removable: Boolean(item.removable),
    adoptable: Boolean(item._adopt),
  }));
  return { ok: true, generatedAt: new Date().toISOString(), items };
}
