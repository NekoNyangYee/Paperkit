import { create } from "zustand";
import {
  clearSelection,
  closeFile,
  errorMessage,
  inspectFile,
  isDesktop,
  synchronizeSelection,
  type FileInfo,
  type CloudDocument,
  type SelectionSnapshot,
} from "@/shared/desktop/files";
import { readWorkspace, writeWorkspace, type TabView } from "@/shared/desktop/workspace";
import { useAuthStore } from "@/features/auth/model/auth-store";

type Phase = "idle" | "restoring" | "checking" | "clearing" | "selected" | "error";
export interface WorkspaceTab {
  id: string;
  file: FileInfo | null;
  view?: TabView;
  dirty?: boolean;
}
const closeGuards = new Map<string, () => Promise<boolean>>();
export function registerTabCloseGuard(id: string, guard: () => Promise<boolean>) {
  closeGuards.set(id, guard);
  return () => {
    if (closeGuards.get(id) === guard) closeGuards.delete(id);
  };
}
interface AppStore {
  scopeOwner: string | null;
  accountInitialized: boolean;
  lastImport: FileInfo | null;
  file: FileInfo | null;
  phase: Phase;
  error: string | null;
  persistenceError: string | null;
  ready: boolean;
  revision: number;
  openedFileId: string | null;
  tabs: WorkspaceTab[];
  activeTabId: string;
  tabNotice: string | null;
  dismissTabNotice: () => void;
  newTab: () => void;
  activateTab: (id: string) => void;
  closeTab: (id: string) => Promise<void>;
  moveTab: (id: string, targetId: string) => void;
  updateView: (fileId: string, view: TabView) => void;
  dismissPersistenceError: () => void;
  openFile: () => void;
  initialize: () => Promise<void>;
  changeOwner: (owner: string | null) => Promise<void>;
  receive: (paths: string[], fromLibrary?: CloudDocument | boolean) => Promise<void>;
  bindCloud: (fileId: string, cloud: CloudDocument) => void;
  replaceFile: (paths: string[]) => Promise<void>;
  clear: () => Promise<void>;
  reportError: (cause: unknown) => void;
}
const emptyTab = (): WorkspaceTab => ({ id: crypto.randomUUID(), file: null });
const initialTab = emptyTab();

// Client owns navigation; Rust validates files and owns live PDF sessions.
export const useFileStore = create<AppStore>((set, get) => {
  let scopeRequest = 0;
  let restoring: { owner: string | null; promise: Promise<void> } | undefined;
  const persist = () => {
    if (!get().ready) return;
    const owner = get().scopeOwner;
    if (!owner || useAuthStore.getState().session?.user.id !== owner) return;
    const { tabs, activeTabId } = get();
    void writeWorkspace(
      {
        version: 1,
        activeTabId,
        tabs: tabs.map(({ id, file, view }) => ({
          id,
          path: file?.path ?? null,
          view,
          cloud: file?.cloud,
        })),
      },
      owner,
    ).catch(() =>
      set({
        persistenceError:
          "탭 상태를 저장하지 못했습니다. 앱을 다시 열면 이전 탭이 복원될 수 있습니다.",
      }),
    );
  };
  const select = (tabs: WorkspaceTab[], activeTabId: string) => {
    const tab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];
    set({
      tabs,
      activeTabId: tab.id,
      file: tab.file,
      openedFileId: tab.file?.id ?? null,
      phase: tab.file ? "selected" : "idle",
      error: null,
    });
    persist();
  };
  const apply = (result: SelectionSnapshot, openImmediately = false) => {
    const file = result.file;
    if (openImmediately && !result.error && file) {
      const existing = get().tabs.find((tab) => tab.file?.path === file.path);
      if (existing) select(get().tabs, existing.id);
      else {
        const current = get().tabs.find((tab) => tab.id === get().activeTabId);
        if (current?.file && !canAddTab()) {
          showTabNotice();
          return;
        }
        const tab = { ...(current?.file ? emptyTab() : (current ?? emptyTab())), file };
        const tabs =
          current && !current.file
            ? get().tabs.map((item) => (item.id === tab.id ? tab : item))
            : [...get().tabs, tab];
        select(tabs, tab.id);
      }
      set({ revision: result.revision });
    } else
      set({
        file,
        revision: result.revision,
        openedFileId: file?.id === get().openedFileId ? get().openedFileId : null,
        phase: result.error ? "error" : file ? "selected" : "idle",
        error: result.error,
      });
  };
  const canAddTab = () =>
    !!get().scopeOwner && get().scopeOwner === useAuthStore.getState().session?.user.id;
  const showTabNotice = () =>
    set({
      tabNotice:
        "새 탭을 추가하려면 로그인해 주세요. 현재 문서를 닫으면 이 탭에서 다른 PDF를 열 수 있습니다.",
    });
  const run = async (
    operation: "check" | "clear",
    paths: string[] = [],
    fromLibrary: CloudDocument | boolean = false,
  ) => {
    if (!get().ready || useAuthStore.getState().busy) return;
    const activeFile = get().tabs.find((tab) => tab.id === get().activeTabId)?.file;
    if (operation === "check" && !canAddTab() && activeFile) {
      if (paths.length !== 1 || activeFile.path !== paths[0]) showTabNotice();
      return;
    }
    const scope = scopeRequest;
    const owner = get().scopeOwner;
    const revision = get().revision + 1;
    set({ revision, phase: operation === "check" ? "checking" : "clearing", error: null });
    try {
      const result =
        operation === "check" ? await inspectFile(paths, revision) : await clearSelection(revision);
      if (scope === scopeRequest && get().scopeOwner === owner && get().revision === revision) {
        if (result.error) set({ phase: "error", error: result.error });
        else {
          if (typeof fromLibrary === "object" && result.file)
            result.file = { ...result.file, cloud: fromLibrary };
          apply(result, operation === "check");
          if (owner && operation === "check" && !fromLibrary && result.file)
            set({ lastImport: result.file });
        }
      } else if (scope !== scopeRequest && result.revision === revision && result.file) {
        void closeFile(result.file.id).catch(() => {});
      }
    } catch (cause) {
      if (scope === scopeRequest && get().revision === revision)
        set({ phase: "error", error: errorMessage(cause) });
    }
  };
  const closing = new Set<string>();
  return {
    scopeOwner: null,
    accountInitialized: false,
    lastImport: null,
    file: null,
    phase: "idle",
    error: null,
    persistenceError: null,
    ready: false,
    bindCloud: (fileId, cloud) => {
      const tab = get().tabs.find((item) => item.file?.id === fileId);
      if (!tab?.file || tab.file.cloud) return;
      const file = { ...tab.file, cloud };
      set({
        tabs: get().tabs.map((item) => (item === tab ? { ...item, file } : item)),
        ...(get().file?.id === fileId ? { file } : {}),
      });
      persist();
    },
    revision: 0,
    openedFileId: null,
    tabs: [initialTab],
    activeTabId: initialTab.id,
    tabNotice: null,
    dismissTabNotice: () => set({ tabNotice: null }),
    newTab: () => {
      if (!get().ready || get().phase === "checking" || useAuthStore.getState().busy) return;
      if (!canAddTab()) return showTabNotice();
      const tab = emptyTab();
      select([...get().tabs, tab], tab.id);
    },
    activateTab: (id) => {
      if (get().phase === "checking" || !get().tabs.some((tab) => tab.id === id)) return;
      select(get().tabs, id);
    },
    closeTab: async (id) => {
      if (
        !get().ready ||
        useAuthStore.getState().busy ||
        closing.has(id) ||
        get().phase === "checking"
      )
        return;
      const tab = get().tabs.find((tab) => tab.id === id);
      if (!tab) return;
      closing.add(id);
      const scope = scopeRequest;
      try {
        const guard = tab.file ? closeGuards.get(tab.file.id) : undefined;
        if (guard && !(await guard())) return;
        if (tab.file) await closeFile(tab.file.id);
        if (scope !== scopeRequest) return;
        const index = get().tabs.findIndex((item) => item.id === id);
        let tabs = get().tabs.filter((item) => item.id !== id);
        if (!tabs.length) tabs = [emptyTab()];
        select(
          tabs,
          get().activeTabId === id ? tabs[Math.min(index, tabs.length - 1)].id : get().activeTabId,
        );
      } finally {
        closing.delete(id);
      }
    },
    moveTab: (id, targetId) => {
      if (!get().ready || useAuthStore.getState().busy || id === targetId) return;
      const tabs = [...get().tabs];
      const from = tabs.findIndex((tab) => tab.id === id),
        to = tabs.findIndex((tab) => tab.id === targetId);
      if (from < 0 || to < 0) return;
      tabs.splice(to, 0, tabs.splice(from, 1)[0]);
      set({ tabs });
      persist();
    },
    updateView: (fileId, view) => {
      const tab = get().tabs.find((tab) => tab.file?.id === fileId);
      if (
        !tab ||
        (tab.view?.pageIndex === view.pageIndex &&
          tab.view.zoom === view.zoom &&
          tab.view.sidebarOpen === view.sidebarOpen)
      )
        return;
      set({ tabs: get().tabs.map((item) => (item.id === tab.id ? { ...item, view } : item)) });
      persist();
    },
    dismissPersistenceError: () => set({ persistenceError: null }),
    openFile: () => {
      const { file, ready, phase } = get();
      if (ready && file && (phase === "selected" || phase === "error"))
        apply({ file, revision: get().revision, error: null }, true);
    },
    initialize: async () => {
      if (!isDesktop() || get().ready) return;
      set({ accountInitialized: true });
      if (!useAuthStore.getState().ready) {
        await new Promise<void>((resolve) => {
          const stop = useAuthStore.subscribe((state) => {
            if (state.ready) {
              stop();
              resolve();
            }
          });
        });
      }
      return get().changeOwner(useAuthStore.getState().session?.user.id ?? null);
    },
    changeOwner: (owner) => {
      if (restoring?.owner === owner && !get().ready) return restoring.promise;
      if (get().ready && get().scopeOwner === owner) return Promise.resolve();
      const request = ++scopeRequest;
      const previous = get().tabs;
      const blank = emptyTab();
      set({
        scopeOwner: owner,
        lastImport: null,
        tabNotice: null,
        ready: false,
        phase: "restoring",
        tabs: [blank],
        activeTabId: blank.id,
        file: null,
        openedFileId: null,
        error: null,
        persistenceError: null,
        revision: get().revision + 1,
      });
      const current = () =>
        request === scopeRequest && (useAuthStore.getState().session?.user.id ?? null) === owner;
      let promise!: Promise<void>;
      promise = (async () => {
        try {
          await Promise.allSettled(
            previous.filter((tab) => tab.file).map((tab) => closeFile(tab.file!.id)),
          );
          if (!current()) return;
          const selection = await synchronizeSelection();
          if (!current()) return;
          // Native selection is live process state, never cross-account history.
          const revision = Math.max(get().revision, selection.revision) + 1;
          set({ revision });
          await clearSelection(revision);
          if (selection.file) await closeFile(selection.file.id).catch(() => {});
          if (!current()) return;
          let saved = null;
          try {
            saved = await readWorkspace(owner);
          } catch {
            if (current())
              set({
                persistenceError: "저장된 탭을 불러오지 못했어요. 새 탭에서 파일을 열어 주세요.",
              });
          }
          if (!current()) return;
          if (owner && saved) {
            const tabs: WorkspaceTab[] = [],
              failures: string[] = [];
            const paths = new Set<string>();
            for (const tab of saved.tabs) {
              if (!current()) return;
              if (!tab.path) {
                tabs.push({ id: tab.id, file: null, view: tab.view });
                continue;
              }
              try {
                let path = tab.path;
                let cloud = tab.cloud;
                if (cloud) {
                  try {
                    const { downloadDocument } = await import("@/features/library/lib/recovery");
                    const latest = await downloadDocument(
                      owner,
                      cloud,
                      path.split(/[\\/]/).pop() || "document.pdf",
                    );
                    path = latest.path;
                    cloud = latest.cloud;
                  } catch {
                    // Offline restore uses the base revision of the copy on disk.
                  }
                  if (!current()) return;
                }
                const revision = get().revision + 1;
                set({ revision });
                const result = await inspectFile([path], revision);
                if (!current()) {
                  if (result.revision === revision && result.file)
                    void closeFile(result.file.id).catch(() => {});
                  return;
                }
                set({ revision: result.revision });
                if (result.error || !result.file)
                  throw new Error(result.error ?? "파일을 열지 못했어요.");
                if (paths.has(result.file.path)) continue;
                paths.add(result.file.path);
                tabs.push({
                  id: tab.id,
                  file: cloud ? { ...result.file, cloud } : result.file,
                  view: tab.view,
                });
              } catch {
                if (current()) failures.push(tab.path);
              }
            }
            if (!tabs.length) tabs.push(emptyTab());
            select(tabs, saved.activeTabId);
            if (failures.length)
              set({
                persistenceError: `일부 파일을 다시 열지 못했어요. 파일의 위치를 확인한 뒤 다시 열어 주세요.\n${failures.join("\n")}`,
              });
          }
          if (current()) set({ ready: true, phase: get().file ? "selected" : "idle" });
        } catch (cause) {
          if (current()) set({ phase: "error", error: errorMessage(cause, "startup") });
        } finally {
          if (restoring?.promise === promise) restoring = undefined;
        }
      })();
      restoring = { owner, promise };
      return promise;
    },
    receive: (paths, fromLibrary) => run("check", paths, fromLibrary),
    replaceFile: (paths) => run("check", paths),
    clear: async () => {
      const tab = get().tabs.find((tab) => tab.file?.id === get().openedFileId);
      if (tab) await get().closeTab(tab.id);
      else await run("clear");
    },
    reportError: (cause) => set({ error: errorMessage(cause), phase: "error" }),
  };
});

// Switch data scopes synchronously before React can render the new identity.
const stopAccountSubscription = useAuthStore.subscribe((state, previous) => {
  if (!state.ready || state.session?.user.id === previous.session?.user.id) return;
  const store = useFileStore.getState();
  if (store.accountInitialized) void store.changeOwner(state.session?.user.id ?? null);
});
import.meta.hot?.dispose(() => stopAccountSubscription());
