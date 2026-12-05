import { isDesktop, type CloudDocument } from "./files";

export interface TabView {
  pageIndex: number;
  zoom: number;
  sidebarOpen: boolean;
}
export interface SavedWorkspace {
  version: 1;
  tabs: { id: string; path: string | null; view?: TabView; cloud?: CloudDocument }[];
  activeTabId: string;
}
let storePromise: Promise<import("@tauri-apps/plugin-store").Store> | undefined;
let writes = Promise.resolve();
function workspaceStore() {
  return (storePromise ??= import("@tauri-apps/plugin-store")
    .then(async ({ load }) => {
      const store = await load("workspace.json", { autoSave: 150 });
      if (await store.delete("workspace")) await store.save();
      return store;
    })
    .catch((cause) => {
      storePromise = undefined;
      throw cause;
    }));
}
export function parseWorkspace(value: unknown): SavedWorkspace | null {
  if (!value || typeof value !== "object") return null;
  const saved = value as Partial<SavedWorkspace>;
  if (saved.version !== 1 || !Array.isArray(saved.tabs) || typeof saved.activeTabId !== "string")
    return null;
  const ids = new Set<string>();
  const tabs: SavedWorkspace["tabs"] = [];
  for (const tab of saved.tabs) {
    if (!tab || typeof tab.id !== "string" || !tab.id || ids.has(tab.id)) continue;
    if (tab.path !== null && (typeof tab.path !== "string" || !tab.path.trim())) continue;
    ids.add(tab.id);
    const view = tab.view;
    tabs.push({
      id: tab.id,
      path: tab.path,
      ...(tab.cloud &&
      /^[0-9a-f-]{36}$/i.test(tab.cloud.id) &&
      /^[a-f0-9]{64}$/.test(tab.cloud.sourceHash) &&
      Number.isSafeInteger(tab.cloud.revision) &&
      tab.cloud.revision >= 0
        ? { cloud: tab.cloud }
        : {}),
      ...(view &&
      Number.isSafeInteger(view.pageIndex) &&
      view.pageIndex >= 0 &&
      Number.isFinite(view.zoom) &&
      view.zoom >= 25 &&
      view.zoom <= 400 &&
      typeof view.sidebarOpen === "boolean"
        ? { view }
        : {}),
    });
  }
  return { version: 1, tabs, activeTabId: saved.activeTabId };
}
export async function readWorkspace(owner: string | null) {
  if (!isDesktop()) return null;
  const store = await workspaceStore();
  if (!owner) return null;
  const saved = await store.get<{ owner: string; workspace: unknown }>(`workspace:${owner}`);
  return saved?.owner === owner ? parseWorkspace(saved.workspace) : null;
}
export function writeWorkspace(workspace: SavedWorkspace, owner: string | null) {
  if (!isDesktop() || !owner) return Promise.resolve();
  const write = writes
    .catch(() => {})
    .then(async () => {
      const store = await workspaceStore();
      await store.set(`workspace:${owner}`, { owner, workspace });
    });
  writes = write;
  return write;
}
export async function flushWorkspace() {
  await writes.catch(() => {});
  if (storePromise) await (await storePromise).save();
}
