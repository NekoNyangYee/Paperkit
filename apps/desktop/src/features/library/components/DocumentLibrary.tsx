import { ActionButton } from "@/shared/ui/action-button";
import { useEffect, useRef, useState } from "react";
import { Bookmark, ChevronDown, FileText, Trash2, RefreshCw } from "lucide-react";
import * as Tabs from "@/shared/ui/tabs";
import { useAuthStore } from "@/features/auth/model/auth-store";
import { useFileStore } from "@/features/file-input/model/file-store";
import { captureAccount, accountIsCurrent } from "@/features/auth/lib/account-scope";
import { isDesktop } from "@/shared/desktop/files";
import { downloadDocument } from "../lib/recovery";
import { Button, deleteTone } from "@/shared/ui/button";
import { SearchInput } from "@/shared/ui/input";
import { IconButton } from "@/shared/ui/icon-button";
import { LoadingStatus } from "@/shared/ui/loading-status";
import { useConfirmDialog } from "@/shared/ui/confirm-dialog";
import { getDocuments, libraryRequest, type LibraryDocument } from "../lib/api";
import { useDocumentStatus } from "../model/document-status";
import { userErrorMessage } from "@/shared/lib/errors";
import { invalidateLibrary } from "../lib/query-cache";
import { ActionContextMenu, ContextMenuItem, ContextMenuSeparator } from "@/shared/ui/context-menu";

function size(bytes: number) {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
const date = new Intl.DateTimeFormat("ko-KR", { month: "short", day: "numeric" });
const pageSize = 50;

function readPage(
  owner: string,
  search: string,
  favorites: boolean,
  offset: number,
  signal: AbortSignal,
) {
  return getDocuments(
    new URLSearchParams({ q: search, favorites: String(favorites), offset: String(offset) }),
    signal,
    owner,
  );
}

export function DocumentLibrary() {
  const owner = useAuthStore((s) => s.session?.user.id);
  if (!owner) return null;
  // Remount when accounts change so another user's search and document list never persist.
  return <DocumentLibraryContent key={owner} owner={owner} />;
}
function DocumentLibraryContent({ owner }: { owner: string }) {
  const [favorites, setFavorites] = useState(false);
  const view = favorites ? "bookmarks" : "all";
  const accessToken = useAuthStore((state) => state.session?.access_token);
  const syncRevision = useDocumentStatus((state) => (state.owner === owner ? state.revision : 0));
  const syncError = useDocumentStatus((state) => (state.owner === owner ? state.error : null));
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<string[]>([]);
  const [deleteCount, setDeleteCount] = useState(0);
  const [deleteMessage, setDeleteMessage] = useState("");
  const [documents, setDocuments] = useState<LibraryDocument[]>([]);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [working, setWorking] = useState<string | null>(null);
  const previousToken = useRef(accessToken);
  const listRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    if (previousToken.current !== accessToken && error) setRevision((value) => value + 1);
    previousToken.current = accessToken;
  }, [accessToken, error]);
  const refresh = () => {
    invalidateLibrary(owner, "documents");
    setOffset(0);
    setRevision((value) => value + 1);
  };
  const ready = useFileStore((s) => s.ready);
  const phase = useFileStore((s) => s.phase);
  const removeDialog = useConfirmDialog({
    kind: "delete",
    title: deleteCount > 1 ? `선택한 문서 ${deleteCount}개 삭제` : "문서함에서 삭제",
    description:
      "내 문서함의 기록, 서버에 보관한 원본과 복구본을 제거합니다. 컴퓨터에 있는 원본 PDF는 유지됩니다.",
  });
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (query.trim() === search) return;
      setDocuments([]);
      setMore(false);
      setLoading(true);
      setSearch(query.trim());
      setOffset(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, search]);
  useEffect(() => {
    const controller = new AbortController();
    listRequest.current = controller;
    setLoading(true);
    setError(null);
    void readPage(owner, search, favorites, offset, controller.signal)
      .then((values) => {
        if (controller.signal.aborted) return;
        if (!offset) setSelection((ids) => ids.filter((id) => values.some((doc) => doc.id === id)));
        setDocuments((previous) =>
          offset
            ? [...previous, ...values.filter((v) => !previous.some((d) => d.id === v.id))]
            : values,
        );
        setMore(values.length === pageSize);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(userErrorMessage(cause, "library"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [owner, search, favorites, offset, revision, syncRevision]);

  const allSelected = !more && documents.length > 0 && selection.length === documents.length;
  async function toggleAll() {
    if (allSelected || !more) {
      setSelection(allSelected ? [] : documents.map((doc) => doc.id));
      return;
    }
    const signal = listRequest.current?.signal;
    if (!signal || signal.aborted) return;
    setWorking("select-all");
    setError(null);
    const results = new Map(documents.map((doc) => [doc.id, doc]));
    try {
      for (let start = documents.length; ; start += pageSize) {
        const page = await readPage(owner, search, favorites, start, signal);
        if (signal.aborted) return;
        for (const doc of page) results.set(doc.id, doc);
        if (page.length < pageSize) break;
      }
      setDocuments([...results.values()]);
      setSelection([...results.keys()]);
      setMore(false);
    } catch (cause) {
      if (!signal.aborted) setError(userErrorMessage(cause, "library"));
    } finally {
      setWorking(null);
    }
  }

  async function toggleFavorite(document: LibraryDocument) {
    setWorking(document.id);
    setError(null);
    try {
      await libraryRequest(
        `/documents/${document.id}/favorite`,
        { method: "PUT", body: JSON.stringify({ favorite: !document.favorite }) },
        owner,
      );
      setOffset(0);
      setRevision((v) => v + 1);
    } catch (cause) {
      setError(userErrorMessage(cause, "favorite"));
    } finally {
      setWorking(null);
    }
  }
  async function remove(ids: string[]) {
    if (!ids.length || working) return;
    const scope = captureAccount(owner);
    setDeleteCount(ids.length);
    if (!(await removeDialog.confirm()) || !accountIsCurrent(scope)) return;
    setWorking("delete");
    setDeleteMessage("");
    setError(null);
    const removed = new Set<string>();
    try {
      for (const id of ids) {
        if (!accountIsCurrent(scope)) return;
        await libraryRequest(`/documents/${id}`, { method: "DELETE" }, owner);
        removed.add(id);
      }
    } catch (cause) {
      if (accountIsCurrent(scope))
        setDeleteMessage(
          `${removed.size}개 삭제 완료. ${ids.length - removed.size}개 남음. ${userErrorMessage(cause, "remove")}`,
        );
    } finally {
      if (accountIsCurrent(scope)) {
        if (removed.size) {
          setDocuments((docs) => docs.filter((doc) => !removed.has(doc.id)));
          setSelection((current) => current.filter((id) => !removed.has(id)));
          if (removed.size === ids.length) refresh();
        }
        setWorking(null);
      }
    }
  }

  const actionsBusy = !!working || loading;
  const listLoading = loading || working === "select-all";
  const cannotOpen = !isDesktop() || !ready || phase === "checking" || actionsBusy;
  async function openDocument(document: LibraryDocument) {
    if (!document.hasOriginal) {
      await useFileStore.getState().receive([document.sourcePath]);
      return;
    }
    const scope = captureAccount(owner);
    setWorking(document.id);
    setError(null);
    try {
      if (!document.sourceHash) throw new Error("missing PDF hash");
      const { path, cloud } = await downloadDocument(
        owner,
        { id: document.id, sourceHash: document.sourceHash, revision: 0 },
        document.displayName,
      );
      if (accountIsCurrent(scope)) {
        invalidateLibrary(owner, "documents");
        await useFileStore.getState().receive([path], cloud);
      }
    } catch (cause) {
      if (accountIsCurrent(scope)) setError(userErrorMessage(cause, "file"));
    } finally {
      if (accountIsCurrent(scope)) setWorking(null);
    }
  }
  return (
    <section aria-labelledby="library-title" className="min-w-0 border-t border-stone-300/80 pt-6">
      {removeDialog.dialog}
      <h2 id="library-title" className="text-base font-semibold">
        내 문서함
      </h2>
      <Tabs.Root
        value={view}
        onValueChange={(value) => {
          setFavorites(value === "bookmarks");
          setOffset(0);
          setDocuments([]);
          setSelection([]);
          setDeleteMessage("");
          setError(null);
          setMore(false);
          setLoading(true);
        }}
      >
        <Tabs.List aria-label="내 문서함 목록" className="mt-2">
          {(["all", "bookmarks"] as const).map((value) => (
            <Tabs.Trigger key={value} value={value} disabled={!!working}>
              {value === "all" ? "전체" : "북마크"}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value={view}>
          <div className="mt-2">
            <SearchInput
              maxLength={255}
              aria-label={favorites ? "북마크 검색" : "내 문서 검색"}
              placeholder="문서 이름으로 검색"
              value={query}
              disabled={!!working}
              onValueChange={(value) => {
                setQuery(value);
                setSelection([]);
                setDeleteMessage("");
              }}
              className="bg-white/70"
            />
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 pl-1 text-xs text-stone-700">
              <input
                type="checkbox"
                className="size-4 accent-emerald-800"
                checked={allSelected}
                ref={(input) => {
                  if (input) input.indeterminate = selection.length > 0 && !allSelected;
                }}
                disabled={actionsBusy || !documents.length || query.trim() !== search}
                onChange={() => void toggleAll()}
              />
              전체 선택
            </label>
            <div className="flex items-center gap-1.5">
              <Button
                className="rounded-lg"
                variant="destructive"
                size="sm"
                disabled={actionsBusy || !selection.length}
                onClick={() => void remove(selection)}
              >
                <Trash2 size={14} aria-hidden="true" />
                삭제
              </Button>
              <IconButton
                icon={RefreshCw}
                className="[&_svg]:size-4"
                label={favorites ? "북마크 새로고침" : "문서함 새로고침"}
                disabled={actionsBusy}
                onClick={() => {
                  if (syncError && !error) useDocumentStatus.getState().retry?.();
                  refresh();
                }}
              />
            </div>
          </div>
          {deleteMessage && (
            <p role="alert" className="mt-2 text-xs text-red-700">
              {deleteMessage}
            </p>
          )}
          {(error || syncError) && (
            <div
              role="alert"
              className="mt-3 flex items-center justify-between gap-2 text-xs text-stone-600"
            >
              <span>{error ?? syncError}</span>
              <ActionButton
                action="retry"
                size="sm"
                variant="ghost"
                disabled={actionsBusy}
                onClick={() => {
                  if (syncError && !error) useDocumentStatus.getState().retry?.();
                  refresh();
                }}
              />
            </div>
          )}
          <div aria-busy={listLoading} className="mt-2">
            {listLoading && <LoadingStatus>문서 목록을 불러오는 중…</LoadingStatus>}
            {!listLoading && !error && documents.length === 0 && (
              <div className="py-9 text-center text-sm text-stone-500">
                <FileText
                  size={25}
                  strokeWidth={1.3}
                  className="mx-auto mb-3 text-stone-400"
                  aria-hidden="true"
                />
                <p>
                  {search
                    ? "검색한 문서가 없습니다."
                    : favorites
                      ? "문서의 북마크 아이콘을 누르면 여기에 모입니다."
                      : "아직 열어본 문서가 없습니다."}
                </p>
              </div>
            )}
            {!listLoading &&
              documents.map((document) => (
                <ActionContextMenu
                  key={document.id}
                  label={document.displayName}
                  items={
                    <>
                      <ContextMenuItem
                        disabled={cannotOpen}
                        onSelect={() => openDocument(document)}
                      >
                        <FileText />
                        문서 열기
                      </ContextMenuItem>
                      <ContextMenuItem
                        disabled={actionsBusy}
                        onSelect={() => void toggleFavorite(document)}
                      >
                        <Bookmark />
                        {document.favorite ? "북마크 해제" : "북마크 추가"}
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem
                        destructive
                        disabled={actionsBusy}
                        onSelect={() => void remove([document.id])}
                      >
                        <Trash2 />
                        문서함에서 삭제
                      </ContextMenuItem>
                    </>
                  }
                >
                  <div className="group flex items-center gap-2 border-b border-stone-200/80 py-2.5 last:border-0">
                    <input
                      type="checkbox"
                      className="ml-1 size-4 shrink-0 accent-emerald-800"
                      aria-label={`${document.displayName} 선택`}
                      disabled={actionsBusy || query.trim() !== search}
                      checked={selection.includes(document.id)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setSelection((ids) =>
                          checked ? [...ids, document.id] : ids.filter((id) => id !== document.id),
                        );
                      }}
                    />
                    <button
                      type="button"
                      title={document.sourcePath}
                      disabled={cannotOpen}
                      onClick={() => openDocument(document)}
                      className="min-w-0 flex-1 rounded px-1.5 py-1 text-left hover:text-emerald-800 focus-visible:outline-emerald-700 disabled:opacity-50"
                    >
                      <span className="block truncate text-sm font-medium">
                        {document.displayName}
                      </span>
                      <span className="mt-1 block truncate text-[11px] text-stone-400">
                        {document.hasOriginal ? "서버 원본 · " : "로컬 경로 · "}
                        {document.sourcePath.replace(/[/\\][^/\\]+$/, "")}
                      </span>
                    </button>
                    <IconButton
                      icon={Trash2}
                      label={`${document.displayName} 문서함에서 삭제`}
                      disabled={!!working || loading}
                      className={`${deleteTone} sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100`}
                      onClick={() => void remove([document.id])}
                    />
                    <span className="hidden w-16 shrink-0 text-right text-xs tabular-nums text-stone-400 sm:block">
                      {size(document.sizeBytes)}
                    </span>
                    <span className="hidden w-20 shrink-0 text-right text-xs text-stone-400 sm:block">
                      {date.format(document.lastOpenedAt)}
                    </span>
                    <IconButton
                      icon={Bookmark}
                      label={`${document.displayName} 북마크 ${document.favorite ? "해제" : "추가"}`}
                      aria-pressed={document.favorite}
                      disabled={!!working || loading}
                      className={
                        document.favorite
                          ? "border-0 text-yellow-500 hover:bg-yellow-100 hover:text-yellow-500 [&_svg]:fill-current [&_svg]:stroke-none"
                          : "text-stone-300 hover:text-stone-600"
                      }
                      onClick={() => void toggleFavorite(document)}
                    />
                  </div>
                </ActionContextMenu>
              ))}
            {more && !listLoading && (
              <Button
                variant="ghost"
                size="sm"
                className="mt-3 w-full"
                disabled={actionsBusy}
                onClick={() => setOffset(documents.length)}
              >
                <ChevronDown size={16} aria-hidden="true" /> 더 보기
              </Button>
            )}
          </div>
        </Tabs.Content>
      </Tabs.Root>
    </section>
  );
}
