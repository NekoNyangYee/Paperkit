import { TitleBar } from "@/app/layout/TitleBar";
import { TabContextMenu } from "./layout/TabContextMenu";
import { LibraryHome } from "@/features/library/components/LibraryHome";
import { LibrarySync } from "@/features/library/components/LibrarySync";
import { PdfPreview } from "@/features/pdf-editor/components/preview/PdfPreview";
import { useFileStore } from "@/features/file-input/model/file-store";
import { useEffect, useState } from "react";
import { useAuthStore } from "@/features/auth/model/auth-store";

export function App() {
  const file = useFileStore((state) => state.file);
  const openedFileId = useFileStore((state) => state.openedFileId);
  const tabs = useFileStore((state) => state.tabs);
  const activeTabId = useFileStore((state) => state.activeTabId);
  const scopeOwner = useFileStore((state) => state.scopeOwner);
  const changingAccount = useAuthStore((state) => state.busy);
  const [visited, setVisited] = useState<Set<string>>(() => new Set());
  useEffect(() => setVisited(new Set()), [scopeOwner]);
  useEffect(() => {
    if (openedFileId) setVisited((previous) => new Set(previous).add(activeTabId));
  }, [activeTabId, openedFileId]);
  return (
    <TabContextMenu tabId={activeTabId}>
      <div className="flex h-screen flex-col overflow-hidden">
        <TitleBar />
        <LibrarySync />
        <div className="min-h-0 flex-1 overflow-auto" inert={changingAccount}>
          {tabs.map(
            (tab) =>
              tab.file &&
              (tab.id === activeTabId || visited.has(tab.id)) && (
                <div
                  key={tab.id}
                  role="tabpanel"
                  id={`panel-${tab.id}`}
                  aria-labelledby={`tab-${tab.id}`}
                  hidden={tab.id !== activeTabId}
                  className="h-full"
                >
                  <PdfPreview
                    key={`${scopeOwner}:${tab.file.id}`}
                    file={tab.file}
                    active={tab.id === activeTabId && !changingAccount}
                  />
                </div>
              ),
          )}
          {!(file && file.id === openedFileId) && (
            <main
              data-workspace-scroll
              role="tabpanel"
              id={`panel-${activeTabId}`}
              aria-labelledby={`tab-${activeTabId}`}
              className="h-full overflow-x-hidden overflow-y-auto px-6 [scrollbar-gutter:stable_both-edges] sm:px-12"
            >
              <LibraryHome key={activeTabId} />
            </main>
          )}
        </div>
      </div>
    </TabContextMenu>
  );
}
