import { ActionButton } from "@/shared/ui/action-button";
import { useEffect, useRef, useState } from "react";
import {
  Copy,
  ArrowUpRight,
  ChevronRight,
  ImagePlus,
  Plus,
  Stamp,
  Trash2,
  Type,
} from "lucide-react";
import { SignatureDialog } from "@/features/pdf-editor/components/stamps/SignatureDialog";
import { useAuthStore } from "@/features/auth/model/auth-store";
import { Button } from "@/shared/ui/button";
import { IconButton } from "@/shared/ui/icon-button";
import { LoadingStatus } from "@/shared/ui/loading-status";
import { Input, Textarea } from "@/shared/ui/input";
import * as Tabs from "@/shared/ui/tabs";
import { Dialog, DialogContent, DialogDescription } from "@/shared/ui/dialog";
import { DialogBreadcrumbs, type DialogCrumb } from "@/shared/ui/dialog-breadcrumbs";
import { useConfirmDialog } from "@/shared/ui/confirm-dialog";
import { useDialogClose } from "@/shared/ui/use-dialog-close";
import { useTools } from "../model/tool-store";
import type { LibraryTool, ToolKind } from "../lib/api";
import { LibrarySignIn } from "./LibrarySignIn";
import { UserFacingError, userErrorMessage, type ErrorContext } from "@/shared/lib/errors";
import { readToolImage } from "../lib/tool-image";
import { ToolEditor } from "./ToolEditor";
import { ToolCard } from "./ToolCard";
import { formatSize } from "@/shared/lib/format-size";
import { usePageTransition } from "@/shared/ui/use-page-transition";
import { ActionContextMenu, ContextMenuItem } from "@/shared/ui/context-menu";

const labels: Record<ToolKind, string> = {
  image: "이미지",
  text: "문구",
  watermark: "워터마크",
  signature: "전자서명",
};
const kinds = ["image", "text", "watermark", "signature"] as const;
const createdDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long" });
// Older API responses contain the payload but omit its byte count.
function storedBytes(tool: LibraryTool) {
  if (tool.kind === "image" || tool.kind === "signature") {
    const encoded = tool.content.slice("data:image/png;base64,".length);
    return Math.max(
      0,
      Math.floor((encoded.length * 3) / 4) -
        (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0),
    );
  }
  return new TextEncoder().encode(tool.content).length;
}
function ToolPreview({ tool, small = false }: { tool: LibraryTool; small?: boolean }) {
  return (
    <div
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded border border-stone-200 bg-stone-50 ${small ? "size-10" : "h-24 w-full"}`}
    >
      {tool.kind === "image" || tool.kind === "signature" ? (
        <img src={tool.content} alt="" className="max-h-full max-w-full object-contain p-2" />
      ) : tool.kind === "watermark" ? (
        small ? (
          <Stamp size={17} strokeWidth={1.5} className="text-stone-400" />
        ) : (
          <span className="max-w-full truncate px-3 text-sm font-semibold tracking-wider text-stone-400">
            {tool.content}
          </span>
        )
      ) : small ? (
        <Type size={18} strokeWidth={1.5} className="text-stone-400" />
      ) : (
        <p className="line-clamp-3 w-full whitespace-pre-wrap px-3 text-xs leading-5 text-stone-600">
          {tool.content}
        </p>
      )}
    </div>
  );
}

export function ToolShelf({ onOpen }: { onOpen: (tool?: LibraryTool) => void }) {
  const { tools, owner, error, loading, load } = useTools();
  if (!owner) return null;
  return (
    <aside
      aria-labelledby="toolbox-title"
      className="min-w-0 border-t border-stone-300/80 pt-6 lg:sticky lg:top-workspace lg:h-[calc(100dvh-2.5rem-2*var(--spacing-workspace))] lg:self-start lg:overflow-y-auto lg:border-l lg:border-t-0 lg:pl-workspace lg:pt-0"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="toolbox-title" className="text-base font-semibold">
          내 도구함
        </h2>
        <IconButton
          className="rounded-lg"
          icon={ChevronRight}
          label="내 도구함 전체 보기"
          data-toolbox-link
          onClick={() => onOpen()}
        />
      </div>
      {!owner ? (
        <LibrarySignIn />
      ) : (
        <>
          {loading && <LoadingStatus>도구함을 불러오는 중…</LoadingStatus>}
          {error && (
            <div role="alert" className="mt-4 text-xs leading-5 text-stone-600">
              {error}
              <ActionButton
                action="retry"
                variant="ghost"
                size="sm"
                onClick={() => void load(owner)}
              />
            </div>
          )}
          {!loading && !error && !tools.length && (
            <p className="py-6 text-xs text-stone-400">도구 없음</p>
          )}
          <div className="mt-2 space-y-2">
            {!loading &&
              tools.slice(0, 4).map((tool) => (
                <ActionContextMenu
                  key={tool.id}
                  label={tool.name}
                  items={
                    <>
                      <ContextMenuItem onSelect={() => onOpen(tool)}>
                        <ArrowUpRight />
                        도구 상세 보기
                      </ContextMenuItem>
                      <ContextMenuItem onSelect={() => onOpen()}>
                        <Stamp />내 도구함 열기
                      </ContextMenuItem>
                    </>
                  }
                >
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-lg text-left hover:bg-stone-200/40 focus-visible:outline-emerald-700"
                    onClick={() => onOpen(tool)}
                  >
                    <ToolPreview tool={tool} small />
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium">{tool.name}</span>
                      <span className="mt-1 block text-[11px] text-stone-400">
                        {labels[tool.kind]}
                      </span>
                    </span>
                  </button>
                </ActionContextMenu>
              ))}
          </div>
        </>
      )}
    </aside>
  );
}

export function ToolboxDialog({
  onClose,
  onUse,
  initialTool,
}: {
  onClose: () => void;
  onUse?: (tool: LibraryTool) => Promise<boolean>;
  initialTool?: LibraryTool;
}) {
  const { owner } = useTools();
  if (!owner) return null;
  return (
    <ToolboxContent
      key={owner ?? "guest"}
      owner={owner}
      onClose={onClose}
      onUse={onUse}
      initialTool={initialTool}
    />
  );
}
export function ToolboxPage({
  owner,
  onBack,
  initialTool,
}: {
  owner: string;
  onBack: () => void;
  initialTool?: LibraryTool;
}) {
  return <ToolboxContent owner={owner} onClose={onBack} initialTool={initialTool} page />;
}
function ToolboxContent({
  owner,
  onClose,
  onUse,
  initialTool,
  page = false,
}: {
  owner?: string;
  onClose: () => void;
  onUse?: (tool: LibraryTool) => Promise<boolean>;
  initialTool?: LibraryTool;
  page?: boolean;
}) {
  const closing = useDialogClose(onClose);
  const { tools, loading, error: loadError, load, add, update, remove } = useTools();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [deleteCount, setDeleteCount] = useState(1);
  const [fileName, setFileName] = useState<string>();
  const { surface, transition } = usePageTransition<HTMLElement>();
  const returnToolId = useRef<string | null>(null);
  const [kind, setKind] = useState<ToolKind>("image");
  const [filter, setFilter] = useState<ToolKind | "all">(initialTool?.kind ?? "all");
  const [openedTool, setOpenedTool] = useState(initialTool);
  const detail = tools.find((tool) => tool.id === openedTool?.id) ?? openedTool;
  const [drawingSignature, setDrawingSignature] = useState(false);
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const imageRequest = useRef(0);
  const mounted = useRef(true);
  const [copied, setCopied] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const removeDialog = useConfirmDialog({
    kind: "delete",
    title: deleteCount > 1 ? `선택한 도구 ${deleteCount}개 삭제` : "도구 삭제",
    description: "저장된 도구를 삭제할까요? 이미 PDF에 넣은 내용은 유지됩니다.",
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      imageRequest.current++;
    };
  }, []);
  const current = () => mounted.current && useAuthStore.getState().session?.user.id === owner;
  const filteredTools = tools.filter((tool) => filter === "all" || tool.kind === filter);
  const useTool = (tool: LibraryTool) => {
    void perform(
      async () => {
        if (onUse) {
          if (await onUse(tool)) closing.close();
        } else {
          await navigator.clipboard.writeText(tool.content);
          if (current()) setCopied(tool.id);
        }
      },
      tool.kind === "text" || (!onUse && tool.kind === "watermark")
        ? "clipboard"
        : tool.kind === "signature"
          ? "signature"
          : "edit",
    );
  };
  async function perform(task: () => Promise<void>, context: ErrorContext = "tools") {
    if (working.current || !owner || !current()) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (cause) {
      if (current()) setError(userErrorMessage(cause, context));
    } finally {
      working.current = false;
      if (current()) setBusy(false);
    }
  }
  async function chooseImage(file: File) {
    const request = ++imageRequest.current;
    await perform(async () => {
      const url = await readToolImage(file);
      if (current() && request === imageRequest.current) {
        setContent(url);
        setFileName(file.name);
        setName((previous) => previous || file.name.replace(/\.[^.]+$/, ""));
      }
    }, "image");
  }
  const close = () => {
    if (!working.current) closing.close();
  };
  function navigate(back: boolean, change: () => void) {
    if (!page) {
      change();
      return;
    }
    void transition(back, change, () => {
      const element = surface.current;
      if (!element) return null;
      if (back) {
        const opener = returnToolId.current
          ? Array.from(element.querySelectorAll<HTMLElement>("[data-tool-id]")).find(
              (node) => node.dataset.toolId === returnToolId.current,
            )
          : element.querySelector<HTMLElement>("[data-add-tool]");
        if (opener) return opener;
      }
      return element.querySelector<HTMLElement>("h1");
    });
  }
  function openTool(tool: LibraryTool, edit = false) {
    returnToolId.current = tool.id;
    navigate(false, () => {
      setOpenedTool(tool);
      setEditing(edit);
      setError(null);
    });
  }
  function showList(nextFilter: ToolKind | "all") {
    navigate(true, () => {
      setEditing(false);
      setDrawingSignature(false);
      setOpenedTool(undefined);
      setAdding(false);
      setFilter(nextFilter);
      setError(null);
    });
  }
  const visibleIds = filteredTools.map((tool) => tool.id);
  const selectedIds = visibleIds.filter((id) => selection.includes(id));
  const allSelected = visibleIds.length > 0 && selectedIds.length === visibleIds.length;
  async function deleteTools(ids: string[]) {
    if (!ids.length || working.current) return;
    setDeleteCount(ids.length);
    if (!(await removeDialog.confirm()) || !current()) return;
    await perform(async () => {
      for (const id of ids) {
        if (!current()) return;
        await remove(id, owner!);
        if (!current()) return;
        setSelection((previous) => previous.filter((value) => value !== id));
      }
      if (detail && ids.includes(detail.id)) showList(filter);
    }, "toolRemove");
  }
  const homePath: DialogCrumb[] = page ? [{ label: "홈", onClick: onClose }] : [];
  const listPath: DialogCrumb[] = [
    ...homePath,
    { label: "내 도구함", onClick: () => showList("all") },
  ];
  if (filter !== "all") listPath.push({ label: labels[filter], onClick: () => showList(filter) });
  const title = adding ? "도구 추가" : (detail?.name ?? "내 도구함");
  const toolboxBody = (
    <>
      <div className={`flex items-center justify-between gap-2 ${page ? "" : "pr-9"}`}>
        <div className="min-w-0">
          <DialogBreadcrumbs
            parents={adding || detail ? listPath : homePath}
            title={title}
            page={page}
            separateTitle={!!detail}
            disabled={busy}
          />
          {!page && (
            <DialogDescription className="sr-only">
              {adding ? "도구 종류 선택" : detail ? labels[detail.kind] : "저장한 도구 목록"}
            </DialogDescription>
          )}
        </div>
        {detail && !editing && (
          <div role="group" aria-label="도구 작업" className="flex shrink-0 items-center gap-1.5">
            <ActionButton
              action="edit"
              variant="edit"
              size="sm"
              disabled={busy}
              onClick={() => setEditing(true)}
            />
            <ActionButton
              action="delete"
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => void deleteTools([detail.id])}
            />
          </div>
        )}
        {owner && !adding && !detail && (
          <Button
            variant="outline"
            size="sm"
            aria-label="도구 추가"
            data-add-tool
            disabled={busy || loading || tools.length >= 50}
            onClick={() => {
              returnToolId.current = null;
              navigate(false, () => {
                setFileName(undefined);
                setAdding(true);
                setContent("");
                setName("");
                setKind(filter === "all" ? "image" : filter);
                setError(null);
              });
            }}
          >
            <Plus size={14} aria-hidden="true" /> 추가하기
          </Button>
        )}
      </div>
      {removeDialog.dialog}
      {drawingSignature && (
        <SignatureDialog
          purpose="tool"
          parents={[...listPath, { label: "도구 추가", onClick: () => setDrawingSignature(false) }]}
          onClose={() => setDrawingSignature(false)}
          onApply={async (png) => {
            if (!current()) return false;
            if (png.length > 1_048_576)
              throw new UserFacingError("서명을 조금 간단하게 그린 뒤 다시 선택해 주세요.");
            setContent(
              `data:image/png;base64,${btoa(png.map((byte) => String.fromCharCode(byte)).join(""))}`,
            );
            setError(null);
            return true;
          }}
        />
      )}
      <div className="pt-2">
        {!owner ? (
          <LibrarySignIn />
        ) : (
          <>
            {adding ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!kind || !content.trim() || !name.trim()) return;
                  void perform(async () => {
                    await add(
                      {
                        name: name.trim(),
                        kind,
                        content,
                        ...(kind === "image" && fileName ? { fileName } : {}),
                      },
                      owner,
                    );
                    if (current()) {
                      showList(filter === "all" ? "all" : kind);
                    }
                  }, "toolSave");
                }}
              >
                <fieldset disabled={busy}>
                  <Tabs.Root
                    value={kind}
                    activationMode="manual"
                    onValueChange={(value) => {
                      imageRequest.current++;
                      setKind(value as ToolKind);
                      setFileName(undefined);
                      setContent("");
                      setError(null);
                    }}
                  >
                    <Tabs.List aria-label="도구 종류">
                      {kinds.map((value) => (
                        <Tabs.Trigger key={value} value={value} disabled={busy}>
                          {labels[value]}
                        </Tabs.Trigger>
                      ))}
                    </Tabs.List>
                    <Tabs.Content value={kind} className="mt-2 space-y-2">
                      <label className="block text-xs font-medium text-stone-600">
                        이름
                        <Input
                          required
                          maxLength={80}
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder={
                            kind === "image"
                              ? "예: 회사 로고"
                              : kind === "signature"
                                ? "예: 내 서명"
                                : kind === "text"
                                  ? "예: 견적서 안내"
                                  : "예: 외부 전달용"
                          }
                          className="mt-2 text-sm"
                        />
                      </label>
                      {kind === "signature" ? (
                        <button
                          type="button"
                          className="flex min-h-36 w-full flex-col items-center justify-center gap-3 rounded-md border border-dashed border-stone-300 bg-stone-50 p-5 text-xs text-stone-500 hover:border-stone-400"
                          onClick={() => setDrawingSignature(true)}
                        >
                          {content ? (
                            <img
                              src={content}
                              alt="보관할 서명 미리보기"
                              className="max-h-32 max-w-full object-contain"
                            />
                          ) : (
                            <Stamp size={25} strokeWidth={1.3} />
                          )}
                          <span>{content ? "서명 다시 그리기" : "서명 그리기"}</span>
                        </button>
                      ) : kind === "image" ? (
                        <div>
                          <input
                            ref={fileInput}
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/bmp"
                            aria-label="보관할 이미지"
                            className="sr-only"
                            tabIndex={-1}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = "";
                              if (file) void chooseImage(file);
                            }}
                          />
                          <button
                            type="button"
                            className="flex min-h-36 w-full flex-col items-center justify-center gap-3 rounded-md border border-dashed border-stone-300 bg-stone-50 p-5 text-xs text-stone-500 hover:border-stone-400"
                            onClick={() => fileInput.current?.click()}
                          >
                            {content ? (
                              <img
                                src={content}
                                alt="보관할 이미지 미리보기"
                                className="max-h-32 max-w-full object-contain"
                              />
                            ) : (
                              <ImagePlus size={25} strokeWidth={1.3} />
                            )}
                            <span>{content ? "다른 이미지 선택" : "로고·도장 이미지 선택"}</span>
                          </button>
                        </div>
                      ) : (
                        <label className="block text-xs font-medium text-stone-600">
                          {kind === "watermark" ? "워터마크 문구" : "내용"}
                          <Textarea
                            required
                            maxLength={4000}
                            rows={5}
                            value={content}
                            onChange={(e) => setContent(e.target.value)}
                            className="mt-2 resize-y text-sm"
                            placeholder={
                              kind === "watermark"
                                ? "예: 검토용 · 외부 배포 금지"
                                : "자주 사용하는 문구를 입력하세요."
                            }
                          />
                        </label>
                      )}
                      <div className="flex justify-end border-t border-stone-100 pt-4">
                        <ActionButton
                          busy={busy}
                          action="save"
                          type="submit"
                          size="sm"
                          disabled={!name.trim() || !content.trim() || busy}
                          className="bg-emerald-900 text-white hover:bg-emerald-800"
                        />
                      </div>
                    </Tabs.Content>
                  </Tabs.Root>
                </fieldset>
              </form>
            ) : detail ? (
              <div className="grid min-w-0 items-start gap-2 border-t border-stone-200 pt-panel md:grid-cols-[minmax(0,2.1fr)_minmax(0,1fr)]">
                <section
                  aria-label="도구 본문"
                  className="flex min-w-0 flex-col gap-2 rounded-panel border border-stone-200 bg-white p-panel"
                >
                  <h2 className="text-sm font-semibold">
                    {labels[detail.kind]} {editing ? "수정" : "미리보기"}
                  </h2>
                  {editing ? (
                    <ToolEditor
                      key={detail.id}
                      tool={detail}
                      busy={busy}
                      perform={perform}
                      onCancel={() => setEditing(false)}
                      onSave={async (draft) => {
                        await update(detail.id, draft, owner);
                        if (current()) setEditing(false);
                      }}
                    />
                  ) : (
                    <div
                      className={`flex min-h-[clamp(14rem,38vh,24rem)] min-w-0 items-center rounded-control bg-stone-50 p-panel ${detail.kind === "text" ? "justify-start" : "justify-center"}`}
                    >
                      {detail.kind === "image" || detail.kind === "signature" ? (
                        <img
                          src={detail.content}
                          alt={detail.name}
                          className={
                            detail.kind === "signature"
                              ? "max-h-[min(36vh,18rem)] w-full max-w-lg object-contain"
                              : "max-h-[min(48vh,26rem)] max-w-full object-contain"
                          }
                        />
                      ) : (
                        <p
                          className={`min-w-0 whitespace-pre-wrap break-words leading-relaxed ${detail.kind === "text" ? "self-start text-left text-sm" : "text-center text-xl font-semibold text-stone-500"}`}
                        >
                          {detail.content}
                        </p>
                      )}
                    </div>
                  )}
                </section>
                <aside aria-label="도구 정보" className="grid min-w-0 gap-2">
                  <section className="grid gap-2 rounded-panel border border-stone-200 bg-white p-panel">
                    <h2 className="text-sm font-semibold">도구 정보</h2>
                    <dl className="divide-y divide-stone-200 text-sm">
                      {[
                        ["파일 이름", detail.fileName ?? detail.name],
                        ["파일 크기", formatSize(detail.sizeBytes ?? storedBytes(detail))],
                        ["생성일", createdDate.format(detail.createdAt)],
                        [
                          "파일 형식",
                          detail.kind === "text" || detail.kind === "watermark"
                            ? "텍스트 (UTF-8)"
                            : "PNG",
                        ],
                      ].map(([label, value]) => (
                        <div key={label} className="grid gap-1 py-2 last:pb-0">
                          <dt className="text-xs text-stone-500">{label}</dt>
                          <dd className="break-all font-medium">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                  {!editing && (
                    <section className="grid justify-items-start gap-2 p-panel">
                      <h2 className="text-sm font-semibold">활용하기</h2>
                      {onUse || detail.kind === "text" || detail.kind === "watermark" ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => useTool(detail)}
                        >
                          {onUse && detail.kind !== "text" ? (
                            <ArrowUpRight size={16} />
                          ) : (
                            <Copy size={16} />
                          )}
                          {onUse && detail.kind !== "text"
                            ? "문서에 사용하기"
                            : copied === detail.id
                              ? "복사됨"
                              : "복사"}
                        </Button>
                      ) : (
                        <p className="text-sm leading-relaxed text-stone-600">
                          {detail.kind === "signature"
                            ? "PDF 편집기에서 전자서명을 열고 ‘내 도구함 · 전자서명’에서 이 서명을 선택하세요."
                            : "PDF 편집기에서 워터마크 유형을 이미지로 바꾼 뒤 ‘내 도구함 · 이미지’에서 선택하세요."}
                        </p>
                      )}
                    </section>
                  )}
                </aside>
              </div>
            ) : (
              <Tabs.Root
                value={filter}
                onValueChange={(value) => {
                  setSelection([]);
                  setFilter(value as ToolKind | "all");
                }}
              >
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <Tabs.List aria-label="도구 필터" className="min-w-0">
                    {(["all", ...kinds] as const).map((value) => (
                      <Tabs.Trigger key={value} value={value} disabled={busy}>
                        {value === "all" ? "전체" : labels[value]}
                      </Tabs.Trigger>
                    ))}
                  </Tabs.List>
                  <span className="ml-auto shrink-0 whitespace-nowrap text-xs tabular-nums text-stone-500">
                    보관한 도구 {loading ? "…" : tools.length} / 50
                  </span>
                </div>
                <Tabs.Content value={filter} className="mt-2">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        className="size-4 accent-emerald-800"
                        checked={allSelected}
                        ref={(node) => {
                          if (node) node.indeterminate = !!selectedIds.length && !allSelected;
                        }}
                        disabled={busy || loading || !visibleIds.length}
                        onChange={() => setSelection(allSelected ? [] : visibleIds)}
                      />
                      전체 선택
                    </label>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busy || loading || !selectedIds.length}
                      onClick={() => void deleteTools(selectedIds)}
                    >
                      <Trash2 size={14} />
                      삭제
                    </Button>
                  </div>
                  {loading && <LoadingStatus>도구함을 불러오는 중…</LoadingStatus>}
                  {!loading && !loadError && !tools.length && (
                    <div className="py-12 text-center">
                      <p className="text-sm text-stone-600">아직 보관한 도구가 없습니다.</p>
                    </div>
                  )}
                  {!loading && !loadError && tools.length > 0 && !filteredTools.length && (
                    <p role="status" className="py-12 text-center text-sm text-stone-500">
                      보관한 {filter === "all" ? "" : `${labels[filter]} `}도구가 없습니다.
                    </p>
                  )}
                  <div
                    className={`grid grid-cols-2 gap-2 sm:grid-cols-3 ${page ? "lg:grid-cols-4" : "max-h-[48vh] overflow-auto"}`}
                  >
                    {!loading &&
                      filteredTools.map((tool) => (
                        <ToolCard
                          key={tool.id}
                          tool={tool}
                          kindLabel={labels[tool.kind]}
                          preview={<ToolPreview tool={tool} />}
                          action={
                            onUse
                              ? tool.kind === "watermark"
                                ? "설정 열기"
                                : tool.kind === "text"
                                  ? "문구 복사"
                                  : "문서에 넣기"
                              : "상세 보기"
                          }
                          checked={selection.includes(tool.id)}
                          disabled={busy}
                          copied={copied === tool.id}
                          onSelect={() =>
                            setSelection((previous) =>
                              previous.includes(tool.id)
                                ? previous.filter((id) => id !== tool.id)
                                : [...previous, tool.id],
                            )
                          }
                          onOpen={() => (onUse ? useTool(tool) : openTool(tool))}
                          onEdit={() => openTool(tool, true)}
                          onDelete={() => void deleteTools([tool.id])}
                        />
                      ))}
                  </div>
                </Tabs.Content>
              </Tabs.Root>
            )}
            {(error || (!adding && loadError)) && (
              <div
                role="alert"
                className="mt-4 flex items-center justify-between gap-3 text-xs leading-5 text-red-700"
              >
                <span>{error ?? loadError}</span>
                {loadError && !adding && (
                  <ActionButton
                    action="retry"
                    variant="ghost"
                    size="sm"
                    disabled={busy || loading}
                    onClick={() => void load(owner)}
                  />
                )}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
  if (page)
    return (
      <section ref={surface} aria-label={title} className="flex w-full flex-1 origin-top flex-col">
        {toolboxBody}
      </section>
    );
  return (
    <Dialog
      open={closing.open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        className="w-[min(94vw,760px)] rounded-xl border border-stone-200 p-4 shadow-none"
        cancelDisabled={busy}
      >
        {toolboxBody}
      </DialogContent>
    </Dialog>
  );
}
