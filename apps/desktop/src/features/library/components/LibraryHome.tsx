import { FileInput } from "@/features/file-input/components/FileInput";
import { DocumentLibrary } from "./DocumentLibrary";
import { ToolShelf, ToolboxPage } from "./Toolbox";
import { useAuthStore } from "@/features/auth/model/auth-store";
import { useState } from "react";
import { usePageTransition } from "@/shared/ui/use-page-transition";
import type { LibraryTool } from "../lib/api";

export function LibraryHome() {
  const owner = useAuthStore((state) => state.session?.user.id);
  if (owner) return <LibraryPages key={owner} owner={owner} />;
  return (
    <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col justify-center py-workspace">
      <FileInput />
    </div>
  );
}

type LibraryPage = { name: "home" } | { name: "tools"; tool?: LibraryTool };
function LibraryPages({ owner }: { owner: string }) {
  const [page, setPage] = useState<LibraryPage>({ name: "home" });
  const { surface, transition } = usePageTransition<HTMLDivElement>();
  async function navigate(next: LibraryPage) {
    if (next.name === page.name) return;
    await transition(
      next.name === "home",
      () => setPage(next),
      () =>
        surface.current?.querySelector<HTMLElement>(
          next.name === "tools" ? ":scope > section h1" : "[data-toolbox-link]",
        ) ?? null,
    );
  }
  return (
    <div
      ref={surface}
      className={`mx-auto flex min-h-full w-full origin-top flex-col py-workspace ${page.name === "tools" ? "max-w-[1184px]" : "max-w-[1120px]"}`}
    >
      <div
        hidden={page.name !== "home"}
        className="grid flex-1 content-start gap-y-2 lg:grid-cols-[minmax(0,1fr)_240px] lg:content-stretch"
      >
        <div className="min-w-0 lg:pr-workspace">
          <FileInput />
          <div className="mt-8">
            <DocumentLibrary />
          </div>
        </div>
        <ToolShelf onOpen={(tool) => void navigate({ name: "tools", tool })} />
      </div>
      {page.name === "tools" && (
        <ToolboxPage
          owner={owner}
          initialTool={page.tool}
          onBack={() => void navigate({ name: "home" })}
        />
      )}
    </div>
  );
}
