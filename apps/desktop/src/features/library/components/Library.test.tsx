import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  documents: vi.fn(),
  tools: vi.fn(),
  receive: vi.fn(),
  readPdf: vi.fn(async () => new TextEncoder().encode("%PDF-1.7\n").buffer),
  cachePdf: vi.fn(async () => "C:/cache/server.pdf"),
  image: vi.fn(),
}));
vi.mock("../lib/api", () => ({
  libraryRequest: mocks.request,
  getDocuments: mocks.documents,
  getTools: mocks.tools,
}));
vi.mock("@/features/auth/lib/client", () => ({ authConfig: null, supabase: null }));
vi.mock("../lib/tool-image", () => ({ readToolImage: mocks.image }));
vi.mock("@/features/pdf-editor/components/stamps/SignatureDialog", () => ({
  SignatureDialog: ({
    onApply,
    onClose,
  }: {
    onApply: (png: number[]) => Promise<boolean>;
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label="전자서명">
      <button
        onClick={async () => {
          if (await onApply([1, 2, 3])) onClose();
        }}
      >
        선택
      </button>
    </div>
  ),
}));
vi.mock("@/shared/desktop/files", async (original) => ({
  ...(await original<object>()),
  isDesktop: () => true,
  readImportPdf: mocks.readPdf,
  cacheLibraryPdf: mocks.cachePdf,
}));
import { useAuthStore } from "@/features/auth/model/auth-store";
import { useFileStore } from "@/features/file-input/model/file-store";
import { useToolStore } from "../model/tool-store";
import { DocumentLibrary } from "./DocumentLibrary";
import { ToolboxDialog, ToolShelf } from "./Toolbox";
import { LibraryHome } from "./LibraryHome";
vi.mock("@/features/file-input/components/FileInput", () => ({ FileInput: () => null }));
import { LibrarySync } from "./LibrarySync";
import { useDocumentStatus } from "../model/document-status";

const document = {
  id: "document-1",
  sourcePath: "C:\\문서\\견적서.pdf",
  displayName: "견적서.pdf",
  sizeBytes: 1024,
  lastOpenedAt: 1_800_000_000_000,
  favorite: false,
};
const tool = {
  id: "tool-1",
  name: "안내 문구",
  kind: "text" as const,
  content: "검토 부탁드립니다.",
  createdAt: 1,
};

async function chooseToolAction(name: string, action: "수정" | "삭제") {
  fireEvent.keyDown(await screen.findByRole("button", { name: name + " 작업" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
}

it("edits inline from the card menu, updates the same card and never applies it to a document", async () => {
  const onUse = vi.fn();
  const updated = { ...tool, name: "수정한 문구", content: "바꾼 내용" };
  mocks.request.mockResolvedValueOnce(updated);
  render(<ToolboxDialog onClose={vi.fn()} onUse={onUse} />);
  await chooseToolAction(tool.name, "수정");
  const editor = within(await screen.findByRole("form", { name: "도구 수정" }));
  const editingActions = editor.getByRole("group", { name: "도구 작업" });
  expect(
    within(editingActions)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["취소", "저장"]);
  expect(screen.queryByRole("button", { name: "삭제" })).toBeNull();
  expect(
    within(screen.getByRole("complementary", { name: "도구 정보" })).queryByRole("button"),
  ).toBeNull();
  expect((editor.getByLabelText("이름") as HTMLInputElement).value).toBe(tool.name);
  expect((editor.getByLabelText("내용") as HTMLTextAreaElement).value).toBe(tool.content);
  expect(editor.queryByRole("tablist", { name: "도구 종류" })).toBeNull();
  expect((editor.getByRole("button", { name: "저장" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(editor.getByLabelText("이름"), { target: { value: updated.name } });
  fireEvent.change(editor.getByLabelText("내용"), { target: { value: updated.content } });
  fireEvent.click(editor.getByRole("button", { name: "저장" }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      `/library/tools/${tool.id}`,
      {
        method: "PUT",
        body: JSON.stringify({ name: updated.name, kind: tool.kind, content: updated.content }),
      },
      "owner-a",
    ),
  );
  await waitFor(() => expect(screen.queryByRole("form", { name: "도구 수정" })).toBeNull());
  const body = within(screen.getByRole("region", { name: "도구 본문" }));
  expect(body.getByRole("heading", { name: "문구 미리보기" })).toBeTruthy();
  expect(body.queryByRole("group", { name: "도구 작업" })).toBeNull();
  const info = within(screen.getByRole("complementary", { name: "도구 정보" }));
  expect(info.getByText("텍스트 (UTF-8)")).toBeTruthy();
  const viewingActions = within(screen.getByRole("group", { name: "도구 작업" }));
  expect(viewingActions.getByRole("button", { name: "수정" })).toBeTruthy();
  expect(viewingActions.getByRole("button", { name: "삭제" })).toBeTruthy();
  expect(useToolStore.getState().tools).toEqual([updated]);
  expect(onUse).not.toHaveBeenCalled();
});

it("keeps the edit draft on save failure and discards changes on cancel", async () => {
  render(<ToolboxDialog onClose={vi.fn()} />);
  await chooseToolAction(tool.name, "수정");
  const editor = within(await screen.findByRole("form", { name: "도구 수정" }));
  fireEvent.change(editor.getByLabelText("내용"), { target: { value: "보관할 수정 내용" } });
  mocks.request.mockRejectedValueOnce(new Error("HTTP 500 private_database_path"));
  fireEvent.click(editor.getByRole("button", { name: "저장" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).not.toContain("private_database");
  expect((editor.getByLabelText("내용") as HTMLTextAreaElement).value).toBe("보관할 수정 내용");
  expect(useToolStore.getState().tools).toEqual([tool]);
  fireEvent.click(editor.getByRole("button", { name: "취소" }));
  await waitFor(() => expect(screen.queryByRole("form", { name: "도구 수정" })).toBeNull());
  await waitFor(() =>
    expect((screen.getByRole("button", { name: "수정" }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "수정" }));
  expect(
    (
      within(await screen.findByRole("form", { name: "도구 수정" })).getByLabelText(
        "내용",
      ) as HTMLTextAreaElement
    ).value,
  ).toBe(tool.content);
  expect(mocks.request).toHaveBeenCalledTimes(1);
});

it.each(["image", "signature"] as const)(
  "edits saved %s content with its existing input tool",
  async (kind) => {
    const original = { ...tool, kind, name: "내 이미지", content: "data:image/png;base64,AA==" };
    mocks.tools.mockResolvedValueOnce([original]);
    const next = "data:image/png;base64,AQID";
    mocks.image.mockResolvedValueOnce(next);
    mocks.request.mockResolvedValueOnce({ ...original, content: next });
    render(<ToolboxDialog onClose={vi.fn()} />);
    if (kind === "signature") {
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        setTransform: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          disconnect() {}
        },
      );
    }
    await chooseToolAction(original.name, "수정");
    const editor = within(await screen.findByRole("form", { name: "도구 수정" }));
    if (kind === "image") {
      expect(editor.getByAltText("수정할 도구 미리보기").getAttribute("src")).toBe(
        original.content,
      );
      const file = new File(["image"], "new.png", { type: "image/png" });
      fireEvent.change(editor.getByLabelText("바꿀 이미지"), { target: { files: [file] } });
      await waitFor(() =>
        expect(editor.getByAltText("수정할 도구 미리보기").getAttribute("src")).toBe(next),
      );
    } else {
      expect(editor.getByLabelText("서명 그리기 영역")).toBeTruthy();
      expect(editor.queryByRole("img")).toBeNull();
      expect((editor.getByRole("button", { name: "저장" }) as HTMLButtonElement).disabled).toBe(
        true,
      );
      const start = editor.getByRole("button", { name: "기존 서명에서 수정" });
      const canvas = editor.getByLabelText("서명 그리기 영역");
      fireEvent.click(start);
      const warning = within(
        await screen.findByRole("alertdialog", { name: "기존 서명 위에 그릴까요?" }),
      );
      expect(warning.getByText(/기존 서명이 교체/)).toBeTruthy();
      fireEvent.click(warning.getByRole("button", { name: "돌아가기" }));
      expect(editor.queryByRole("img")).toBeNull();
      fireEvent.click(start);
      fireEvent.click(
        within(await screen.findByRole("alertdialog")).getByRole("button", { name: "계속" }),
      );
      const base = await editor.findByAltText("편집 바탕으로 불러온 기존 서명");
      expect(base.getAttribute("src")).toBe(original.content);
      fireEvent.load(base);
      expect(editor.getByLabelText("서명 그리기 영역")).toBe(canvas);
      expect(mocks.request).not.toHaveBeenCalled();
      fireEvent.change(editor.getByLabelText("이름"), { target: { value: "복원한 서명" } });
    }
    fireEvent.click(editor.getByRole("button", { name: "저장" }));
    await waitFor(() =>
      expect(mocks.request).toHaveBeenCalledWith(
        `/library/tools/${tool.id}`,
        {
          method: "PUT",
          body: JSON.stringify(
            kind === "image"
              ? { name: original.name, kind, content: next, fileName: "new.png" }
              : { name: "복원한 서명", kind, content: original.content },
          ),
        },
        "owner-a",
      ),
    );
  },
);

it("does not put a late update response into another account's toolbox", async () => {
  useToolStore.setState({ owner: "owner-a", tools: [tool] });
  let resolve!: (tool: typeof other) => void;
  const other = { ...tool, name: "다른 계정 문구" };
  mocks.request.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const update = useToolStore
    .getState()
    .update(tool.id, { ...tool, name: "수정한 문구" }, "owner-a");
  login("owner-b");
  useToolStore.setState({ owner: "owner-b", tools: [other] });
  resolve({ ...other, name: "늦은 응답" });
  await update;
  expect(useToolStore.getState().tools).toEqual([other]);
  expect(useToolStore.getState().owner).toBe("owner-b");
});
function login(id = "owner-a") {
  useAuthStore.setState({ session: { user: { id } } as never, ready: true, busy: false });
}
beforeEach(() => {
  login();
  useFileStore.setState({
    scopeOwner: "owner-a",
    ready: true,
    phase: "idle",
    receive: mocks.receive,
    file: null,
    lastImport: null,
    openedFileId: null,
    persistenceError: null,
  });
  useDocumentStatus.setState({ owner: null, error: null, revision: 0 });
  useToolStore.setState({ owner: null, tools: [], error: null, loading: false });
  mocks.documents.mockReset().mockResolvedValue([document]);
  mocks.tools.mockReset().mockResolvedValue([tool]);
  mocks.request.mockReset().mockResolvedValue(tool);
  mocks.image.mockReset();
  mocks.receive.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("opens a recorded local path and updates favorites through the server", async () => {
  render(<DocumentLibrary />);
  fireEvent.click(await screen.findByRole("button", { name: /견적서\.pdf 로컬 경로/ }));
  expect(mocks.receive).toHaveBeenCalledWith([document.sourcePath]);
  fireEvent.click(screen.getByRole("button", { name: "견적서.pdf 북마크 추가" }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      "/documents/document-1/favorite",
      { method: "PUT", body: '{"favorite":true}' },
      "owner-a",
    ),
  );
  await waitFor(() => expect(mocks.documents).toHaveBeenCalledTimes(2));
  fireEvent.change(screen.getByRole("searchbox", { name: "내 문서 검색" }), {
    target: { value: "견적" },
  });
  await waitFor(() => expect(mocks.documents.mock.calls.at(-1)?.[0].get("q")).toBe("견적"));
});

it("keeps the existing document list usable after refresh fails and recovers on retry", async () => {
  render(<DocumentLibrary />);
  await screen.findByText(document.displayName);
  mocks.documents.mockRejectedValueOnce(new Error("HTTP 503 sqlite_private_path"));
  fireEvent.click(screen.getByRole("button", { name: "문서함 새로고침" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("파일 선택으로 작업을 계속");
  expect(alert.textContent).not.toContain("sqlite");
  expect(screen.getByText(document.displayName)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(screen.getByText(document.displayName)).toBeTruthy();
});

it("clears the document search with the custom control and returns focus to the input", async () => {
  render(<DocumentLibrary />);
  const input = screen.getByRole<HTMLInputElement>("searchbox");
  fireEvent.change(input, { target: { value: "보고서" } });
  await waitFor(() => expect(mocks.documents.mock.calls.at(-1)?.[0].get("q")).toBe("보고서"));
  fireEvent.click(screen.getByRole("button", { name: "검색어 지우기" }));
  expect(input.value).toBe("");
  expect(window.document.activeElement).toBe(input);
  expect(screen.queryByRole("button", { name: "검색어 지우기" })).toBeNull();
  await waitFor(() => expect(mocks.documents.mock.calls.at(-1)?.[0].get("q")).toBe(""));
});

it("selects only the active tool category and retains failed deletions for retry", async () => {
  const next = { ...tool, id: "tool-2", name: "다음 문구" };
  const image = {
    ...tool,
    id: "logo",
    kind: "image",
    name: "로고",
    content: "data:image/png;base64,AQID",
  };
  mocks.tools.mockResolvedValue([tool, next, image]);
  render(<ToolboxDialog onClose={vi.fn()} />);
  await screen.findByText(next.name);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "문구" }), { button: 0 });
  fireEvent.click(screen.getByRole("checkbox", { name: "전체 선택" }));
  fireEvent.click(screen.getByRole("button", { name: "삭제" }));
  const dialog = await screen.findByRole("alertdialog", { name: "선택한 도구 2개 삭제" });
  expect(mocks.request).not.toHaveBeenCalled();
  mocks.request.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(within(dialog).getByRole("button", { name: "삭제" }));
  await screen.findByRole("alert");
  expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "다음 문구 선택" }).checked).toBe(
    true,
  );
  expect(screen.queryByText(tool.name)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "삭제" }));
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "삭제" }),
  );
  await waitFor(() => expect(screen.queryByText(next.name)).toBeNull());
  expect(useToolStore.getState().tools).toEqual([image]);
});

it("replaces cached document rows with a loading status until refresh completes", async () => {
  render(<DocumentLibrary />);
  await screen.findByText(document.displayName);
  let finish!: (rows: (typeof document)[]) => void;
  mocks.documents.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.click(screen.getByRole("button", { name: "문서함 새로고침" }));
  expect(screen.getByRole("status").textContent).toBe("문서 목록을 불러오는 중…");
  expect(screen.queryByText(document.displayName)).toBeNull();
  await act(async () => finish([{ ...document, displayName: "갱신.pdf" }]));
  expect(screen.getByText("갱신.pdf")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
});

it("selects all matching bookmarks across pages and clears the selection in one click", async () => {
  const matches = Array.from({ length: 51 }, (_, i) => ({
    ...document,
    id: `match-${i}`,
    displayName: `계약서-${i}.pdf`,
    favorite: true,
  }));
  mocks.documents.mockImplementation(async (params: URLSearchParams) => {
    if (params.get("favorites") !== "true" || params.get("q") !== "계약서") return [document];
    const start = Number(params.get("offset"));
    return matches.slice(start, start + 50);
  });
  render(<DocumentLibrary />);
  await screen.findByText(document.displayName);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "북마크" }), { button: 0 });
  fireEvent.change(screen.getByRole("searchbox", { name: "북마크 검색" }), {
    target: { value: "계약서" },
  });
  fireEvent.click(await screen.findByRole("checkbox", { name: "계약서-0.pdf 선택" }));
  const selectAll = screen.getByRole<HTMLInputElement>("checkbox", { name: "전체 선택" });
  expect(selectAll.indeterminate).toBe(true);
  fireEvent.click(selectAll);
  expect(
    (await screen.findByRole<HTMLInputElement>("checkbox", { name: "계약서-50.pdf 선택" })).checked,
  ).toBe(true);
  expect(selectAll.checked).toBe(true);
  expect(selectAll.indeterminate).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "삭제" }));
  const confirm = await screen.findByRole("alertdialog", { name: "선택한 문서 51개 삭제" });
  fireEvent.click(within(confirm).getByRole("button", { name: "취소" }));
  expect(mocks.request).not.toHaveBeenCalled();
  fireEvent.click(selectAll);
  expect(screen.queryAllByRole("checkbox", { checked: true })).toHaveLength(0);
});

it("automatically recovers both lists when the same account receives a renewed token", async () => {
  mocks.documents.mockRejectedValueOnce(new Error("expired request"));
  mocks.tools.mockRejectedValueOnce(new Error("expired request"));
  render(
    <>
      <DocumentLibrary />
      <ToolShelf onOpen={vi.fn()} />
    </>,
  );
  await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
  act(() =>
    useAuthStore.setState({
      session: { user: { id: "owner-a" }, access_token: "renewed-test-token" } as never,
    }),
  );
  await waitFor(() => expect(screen.queryAllByRole("alert")).toHaveLength(0));
  expect(screen.getByText(document.displayName)).toBeTruthy();
  expect(screen.getByText(tool.name)).toBeTruthy();
  expect(mocks.documents).toHaveBeenCalledTimes(2);
  expect(mocks.tools).toHaveBeenCalledTimes(2);
});

it("keeps document removal behind confirmation and clears records on sign-out", async () => {
  render(<DocumentLibrary />);
  fireEvent.click(await screen.findByRole("button", { name: "견적서.pdf 문서함에서 삭제" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(mocks.request).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
  expect(mocks.request).not.toHaveBeenCalled();
  act(() => useAuthStore.setState({ session: null }));
  expect(screen.queryByText("견적서.pdf")).toBeNull();
  expect(screen.queryByRole("heading", { name: "내 문서함" })).toBeNull();
  expect(screen.queryByRole("button", { name: "로그인" })).toBeNull();
});

it("switches library tabs in place and updates the list when a bookmark is removed", async () => {
  const other = { ...document, id: "other", displayName: "일반.pdf" };
  let starred = true;
  mocks.documents.mockImplementation(async (params: URLSearchParams) =>
    params.get("favorites") === "true"
      ? starred
        ? [{ ...document, favorite: true }]
        : []
      : [{ ...document, favorite: starred }, other],
  );
  mocks.request.mockImplementation(async () => {
    starred = false;
  });
  render(<DocumentLibrary />);
  await screen.findByText(other.displayName);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "북마크" }), { button: 0 });
  expect(screen.queryByRole("dialog")).toBeNull();
  const list = within(await screen.findByRole("tabpanel", { name: "북마크" }));
  expect(await list.findByText(document.displayName)).toBeTruthy();
  expect(list.queryByText(other.displayName)).toBeNull();
  fireEvent.click(list.getByRole("button", { name: "견적서.pdf 북마크 해제" }));
  expect(await list.findByText("문서의 북마크 아이콘을 누르면 여기에 모입니다.")).toBeTruthy();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "전체" }), { button: 0 });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "견적서.pdf 북마크 추가" }).getAttribute("aria-pressed"),
    ).toBe("false"),
  );
});

it("confirms a bulk deletion once and leaves only the failed selection for retry", async () => {
  const second = { ...document, id: "second", displayName: "추가.pdf" };
  const third = { ...document, id: "third", displayName: "남겨둘.pdf" };
  let records = [document, second, third];
  mocks.documents.mockImplementation(async () => [...records]);
  let fail = true;
  mocks.request.mockImplementation(async (path: string) => {
    if (path.endsWith("/second") && fail) {
      fail = false;
      throw new Error("network");
    }
    records = records.filter((doc) => path !== "/documents/" + doc.id);
  });
  render(<DocumentLibrary />);
  fireEvent.click(await screen.findByRole("checkbox", { name: "견적서.pdf 선택" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "추가.pdf 선택" }));
  fireEvent.click(screen.getByRole("button", { name: "삭제" }));
  expect(mocks.request).not.toHaveBeenCalled();
  fireEvent.click(
    within(await screen.findByRole("alertdialog", { name: "선택한 문서 2개 삭제" })).getByRole(
      "button",
      { name: "삭제" },
    ),
  );
  expect((await screen.findByRole("alert")).textContent).toContain("1개 삭제 완료");
  expect(screen.queryByText(document.displayName)).toBeNull();
  expect(
    (screen.getByRole("checkbox", { name: "추가.pdf 선택" }) as HTMLInputElement).checked,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "삭제" }));
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "삭제" }),
  );
  await waitFor(() => expect(screen.queryByText(second.displayName)).toBeNull());
  expect(screen.getByText(third.displayName)).toBeTruthy();
  expect(mocks.request.mock.calls.map((call) => call[0])).toEqual([
    "/documents/document-1",
    "/documents/second",
    "/documents/second",
  ]);
});

it("finishes the home exit before the toolbox enters and restores focus on return", async () => {
  const { container } = render(<LibraryHome />);
  const surface = container.firstElementChild as HTMLElement;
  const finishes: (() => void)[] = [];
  const animate = vi.fn(() => ({
    finished: new Promise<void>((resolve) => finishes.push(resolve)),
    cancel: vi.fn(),
  }));
  Object.defineProperty(surface, "animate", { value: animate });
  const open = screen.getByRole("button", { name: "내 도구함 전체 보기" });
  open.focus();
  fireEvent.click(open);
  fireEvent.click(open);
  expect(animate).toHaveBeenCalledTimes(1);
  expect(animate).toHaveBeenCalledWith(
    [
      { opacity: 1, transform: "none" },
      { opacity: 0, transform: "scale(0.985)" },
    ],
    expect.anything(),
  );
  expect(screen.queryByRole("region", { name: "내 도구함" })).toBeNull();
  await act(async () => finishes.shift()!());
  expect(animate).toHaveBeenLastCalledWith(
    [
      { opacity: 0, transform: "translateX(12px)" },
      { opacity: 1, transform: "none" },
    ],
    expect.anything(),
  );
  await act(async () => finishes.shift()!());
  expect(window.document.activeElement).toBe(screen.getByRole("heading", { name: "내 도구함" }));
  fireEvent.click(screen.getByRole("button", { name: "홈" }));
  expect(animate).toHaveBeenLastCalledWith(
    [
      { opacity: 1, transform: "none" },
      { opacity: 0, transform: "translateX(12px)" },
    ],
    expect.anything(),
  );
  await act(async () => finishes.shift()!());
  expect(animate).toHaveBeenLastCalledWith(
    [
      { opacity: 0, transform: "scale(0.985)" },
      { opacity: 1, transform: "none" },
    ],
    expect.anything(),
  );
  await act(async () => finishes.shift()!());
  expect(window.document.activeElement).toBe(open);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  fireEvent.click(open);
  fireEvent.click(screen.getByRole("button", { name: "홈" }));
  expect(animate).toHaveBeenCalledTimes(4);
  expect(window.document.activeElement).toBe(open);
});

it("opens all tools from the shelf chevron and offers creation inside the toolbox", async () => {
  useToolStore.setState({ owner: "owner-a", tools: [tool] });
  render(<LibraryHome />);
  expect(screen.queryByRole("button", { name: "도구 추가" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "내 도구함 전체 보기" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  const list = within(await screen.findByRole("region", { name: "내 도구함" }));
  expect(await list.findByText(tool.name)).toBeTruthy();
  const add = list.getByRole("button", { name: "도구 추가" });
  await waitFor(() => expect(add.hasAttribute("disabled")).toBe(false));
  fireEvent.click(add);
  const dialog = await screen.findByRole("region", { name: "도구 추가" });
  for (const name of ["이미지", "문구", "워터마크", "전자서명"])
    expect(within(dialog).getByRole("tab", { name })).toBeTruthy();
  expect(within(dialog).queryByText("목록으로")).toBeNull();
  expect(within(dialog).getByRole("tab", { name: "이미지" }).getAttribute("aria-selected")).toBe(
    "true",
  );
  expect(within(dialog).getByLabelText("이름")).toBeTruthy();
  expect(within(dialog).getByRole("button", { name: "로고·도장 이미지 선택" })).toBeTruthy();
  fireEvent.mouseDown(within(dialog).getByRole("tab", { name: "문구" }), { button: 0 });
  expect(within(dialog).getByLabelText("내용")).toBeTruthy();
  expect(within(dialog).queryByText("이 도구는 내 계정에 저장됩니다.")).toBeNull();
  fireEvent.click(within(dialog).getByRole("button", { name: "홈" }));
  expect(await screen.findByRole("heading", { name: "내 문서함" })).toBeTruthy();
});

it("keeps failed document registration in the library instead of interrupting PDF editing", async () => {
  const file = {
    id: "local-1",
    path: document.sourcePath,
    name: document.displayName,
    sizeBytes: 1024,
  };
  mocks.request.mockRejectedValueOnce(new Error("문서를 기록하지 못했습니다."));
  useFileStore.setState({ file, lastImport: file, openedFileId: file.id });
  render(<LibrarySync />);
  await waitFor(() =>
    expect(useDocumentStatus.getState().error).toBe(
      "문서함을 잠시 불러올 수 없어요. 파일 선택으로 작업을 계속할 수 있습니다.",
    ),
  );
  expect(useFileStore.getState().persistenceError).toBeNull();
  expect(useFileStore.getState().openedFileId).toBe(file.id);
  expect(mocks.request).toHaveBeenCalledWith(
    "/library/import",
    expect.objectContaining({
      method: "POST",
      headers: {
        "Content-Type": "application/pdf",
        "X-Paperkit-Path": btoa(String.fromCharCode(...new TextEncoder().encode(file.path))),
      },
      body: new TextEncoder().encode("%PDF-1.7\n").buffer,
    }),
    "owner-a",
  );
});

it("saves a reusable text tool and applies an existing image only through the editor callback", async () => {
  const onUse = vi.fn().mockResolvedValue(true);
  const onClose = vi.fn();
  render(<ToolboxDialog onClose={onClose} onUse={onUse} />);
  await screen.findByText(tool.name);
  mocks.request.mockResolvedValueOnce({ ...tool, id: "tool-2", name: "납품 안내" });
  fireEvent.click(screen.getByRole("button", { name: "도구 추가" }));
  fireEvent.mouseDown(screen.getByRole("tab", { name: "문구" }), { button: 0 });
  fireEvent.change(screen.getByLabelText("이름"), { target: { value: "납품 안내" } });
  fireEvent.change(screen.getByLabelText("내용"), {
    target: { value: "첨부 자료를 확인해 주세요." },
  });
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      "/library/tools",
      {
        method: "POST",
        body: JSON.stringify({
          name: "납품 안내",
          kind: "text",
          content: "첨부 자료를 확인해 주세요.",
        }),
      },
      "owner-a",
    ),
  );
  await waitFor(() => expect(screen.queryByLabelText("이름")).toBeNull());
  const image = {
    ...tool,
    id: "image-1",
    name: "회사 로고",
    kind: "image" as const,
    content: "data:image/png;base64,AQID",
  };
  act(() => useToolStore.setState({ owner: "owner-a", tools: [image] }));
  fireEvent.click(screen.getByRole("button", { name: "회사 로고 문서에 넣기" }));
  await waitFor(() => expect(onUse).toHaveBeenCalledWith(image));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});

it("opens a shelf item's details and navigates back through its category to create a matching tool", async () => {
  render(<LibraryHome />);
  fireEvent.click(await screen.findByRole("button", { name: /안내 문구/ }));
  const detail = within(await screen.findByRole("region", { name: tool.name }));
  expect(detail.getByText(tool.content)).toBeTruthy();
  fireEvent.click(detail.getByRole("button", { name: "문구" }));
  const add = within(screen.getByRole("region", { name: "내 도구함" })).getByRole("button", {
    name: "도구 추가",
  });
  await waitFor(() => expect(add.hasAttribute("disabled")).toBe(false));
  fireEvent.click(add);
  const create = within(screen.getByRole("region", { name: "도구 추가" }));
  expect(
    within(create.getByRole("tablist", { name: "도구 종류" }))
      .getByRole("tab", { name: "문구" })
      .getAttribute("aria-selected"),
  ).toBe("true");
  fireEvent.click(within(create.getByRole("navigation")).getByRole("button", { name: "문구" }));
  expect(
    within(screen.getByRole("tablist", { name: "도구 필터" }))
      .getByRole("tab", { name: "문구" })
      .getAttribute("aria-selected"),
  ).toBe("true");
});
it("filters cards by kind and copies text from detail without triggering actions on delete", async () => {
  const image = {
    ...tool,
    id: "image",
    name: "로고",
    kind: "image" as const,
    content: "data:image/png;base64,AQID",
  };
  const signature = { ...image, id: "sign", name: "내 서명", kind: "signature" as const };
  mocks.tools.mockResolvedValueOnce([tool, image, signature]);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  render(<ToolboxDialog onClose={() => {}} />);
  await screen.findByText(tool.name);
  const filters = screen.getByRole("tablist", { name: "도구 필터" });
  fireEvent.mouseDown(within(filters).getByRole("tab", { name: "이미지" }), { button: 0 });
  expect(screen.getByText("로고")).toBeTruthy();
  expect(screen.queryByText(tool.name)).toBeNull();
  expect(screen.queryByText("내 서명")).toBeNull();
  fireEvent.mouseDown(within(filters).getByRole("tab", { name: "전자서명" }), { button: 0 });
  expect(screen.getByText("내 서명")).toBeTruthy();
  expect(screen.queryByText("로고")).toBeNull();
  fireEvent.mouseDown(within(filters).getByRole("tab", { name: "워터마크" }), { button: 0 });
  expect(screen.getByRole("status").textContent).toContain("보관한 워터마크 도구가 없습니다.");
  fireEvent.mouseDown(within(filters).getByRole("tab", { name: "문구" }), { button: 0 });
  await chooseToolAction(tool.name, "삭제");
  expect(writeText).not.toHaveBeenCalled();
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "취소" }),
  );
  fireEvent.click(screen.getByRole("button", { name: `${tool.name} 상세 보기` }));
  const detail = within(screen.getByRole("dialog", { name: tool.name }));
  fireEvent.click(detail.getByRole("button", { name: "복사" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(tool.content));
  expect(await screen.findByText("복사됨")).toBeTruthy();
  expect(screen.queryByText("복사")).toBeNull();
  fireEvent.click(detail.getByRole("button", { name: "내 도구함" }));
  expect(screen.getByText("로고")).toBeTruthy();
  expect(screen.getByText("내 서명")).toBeTruthy();
});

it("saves a drawn signature as a distinct reusable tool", async () => {
  mocks.request.mockResolvedValueOnce({
    ...tool,
    id: "new-signature",
    name: "내 서명",
    kind: "signature",
    content: "data:image/png;base64,AQID",
  });
  const onClose = vi.fn();
  render(<ToolboxDialog onClose={onClose} />);
  const add = screen.getByRole("button", { name: "도구 추가" });
  await waitFor(() => expect(add.hasAttribute("disabled")).toBe(false));
  fireEvent.click(add);
  const kinds = screen.getByRole("tablist", { name: "도구 종류" });
  fireEvent.mouseDown(within(kinds).getByRole("tab", { name: "전자서명" }), { button: 0 });
  fireEvent.change(screen.getByLabelText("이름"), { target: { value: "내 서명" } });
  expect((screen.getByRole("button", { name: "저장" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "서명 그리기" }));
  fireEvent.click(
    within(await screen.findByRole("dialog", { name: "전자서명" })).getByRole("button", {
      name: "선택",
    }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "전자서명" })).toBeNull());
  expect(screen.getByAltText("보관할 서명 미리보기")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      "/library/tools",
      {
        method: "POST",
        body: JSON.stringify({
          name: "내 서명",
          kind: "signature",
          content: "data:image/png;base64,AQID",
        }),
      },
      "owner-a",
    ),
  );
  expect(await screen.findByRole("dialog", { name: "내 도구함" })).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
});

it("does not show a previous account's tools when a late request completes", async () => {
  let resolve!: (value: (typeof tool)[]) => void;
  mocks.tools.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  render(<ToolboxDialog onClose={() => {}} />);
  act(() => login("owner-b"));
  await act(async () => {
    resolve([{ ...tool, name: "이전 계정의 문구" }]);
  });
  await waitFor(() => expect(mocks.tools).toHaveBeenCalledWith("owner-b"));
  expect(screen.queryByText("이전 계정의 문구")).toBeNull();
});

it("registers an opened document once across StrictMode, tab switches and token rotations", async () => {
  const file = { id: "dedup-open", path: "C:/dedup.pdf", name: "dedup.pdf", sizeBytes: 100 };
  useFileStore.setState({ file, lastImport: file, openedFileId: file.id });
  const view = render(
    <StrictMode>
      <LibrarySync />
    </StrictMode>,
  );
  await waitFor(() => expect(mocks.request).toHaveBeenCalledOnce());
  act(() => useFileStore.setState({ file: null, openedFileId: null }));
  act(() => useFileStore.setState({ file, lastImport: file, openedFileId: file.id }));
  act(() =>
    useAuthStore.setState({
      session: { user: { id: "owner-a" }, access_token: "renewed" } as never,
    }),
  );
  view.unmount();
  render(<LibrarySync />);
  await act(async () => {});
  expect(mocks.request).toHaveBeenCalledOnce();
});

it("does not register a guest or another account's open file after login", async () => {
  const file = { id: "guest-open", path: "C:/guest.pdf", name: "guest.pdf", sizeBytes: 100 };
  act(() => useAuthStore.setState({ session: null }));
  useFileStore.setState({ scopeOwner: null, file, openedFileId: file.id });
  render(<LibrarySync />);
  act(() => login("owner-b"));
  await act(async () => {});
  expect(mocks.request).not.toHaveBeenCalled();
});

it("does not apply a late document registration after an A to B to A account change", async () => {
  let finish!: (value: unknown) => void;
  mocks.request.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const file = { id: "late-open", path: "C:/late.pdf", name: "late.pdf", sizeBytes: 100 };
  useFileStore.setState({ file, lastImport: file, openedFileId: file.id });
  const view = render(<LibrarySync />);
  await waitFor(() => expect(mocks.request).toHaveBeenCalledOnce());
  view.unmount();
  act(() => {
    login("owner-b");
    login("owner-a");
  });
  const revision = useDocumentStatus.getState().revision;
  await act(async () => {
    finish({});
  });
  expect(useDocumentStatus.getState().revision).toBe(revision);
});

it("does not reload a healthy document list just because its access token rotates", async () => {
  render(<DocumentLibrary />);
  await screen.findByText(document.displayName);
  act(() =>
    useAuthStore.setState({
      session: { user: { id: "owner-a" }, access_token: "rotated" } as never,
    }),
  );
  await act(async () => {});
  expect(mocks.documents).toHaveBeenCalledOnce();
});

it("does not accept a stale tool update after returning to the original account", async () => {
  let finish!: (value: typeof tool) => void;
  mocks.request.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  useToolStore.setState({ owner: "owner-a", tools: [tool] });
  const pending = useToolStore.getState().update(tool.id, { ...tool, name: "late" }, "owner-a");
  login("owner-b");
  login("owner-a");
  useToolStore.setState({ owner: "owner-a", tools: [tool] });
  finish({ ...tool, name: "late" });
  await pending;
  expect(useToolStore.getState().tools).toEqual([tool]);
});

it("opens the stored original on a computer without the source path", async () => {
  const stored = { ...document, hasOriginal: true, sourceHash: "a".repeat(64) };
  const pdf = new TextEncoder().encode("%PDF-1.7\\n").buffer;
  mocks.documents.mockResolvedValue([stored]);
  mocks.request.mockResolvedValueOnce(null).mockResolvedValueOnce(pdf);
  render(<DocumentLibrary />);
  fireEvent.click(await screen.findByText(document.displayName));
  await waitFor(() =>
    expect(mocks.receive).toHaveBeenCalledWith(["C:/cache/server.pdf"], {
      id: stored.id,
      sourceHash: stored.sourceHash,
      revision: 0,
    }),
  );
  expect(mocks.cachePdf).toHaveBeenCalledWith(
    "owner-a",
    { id: stored.id, displayName: stored.displayName, sourceHash: stored.sourceHash },
    pdf,
  );
  expect(mocks.receive).not.toHaveBeenCalledWith([document.sourcePath]);
});

it("opens the latest server edit with its revision on another computer", async () => {
  const sourceHash = "a".repeat(64);
  const snapshotHash = "b".repeat(64);
  const pdf = new TextEncoder().encode("%PDF-1.7 edited").buffer;
  mocks.documents.mockResolvedValue([{ ...document, hasOriginal: true, sourceHash }]);
  mocks.request
    .mockResolvedValueOnce({ revision: 3, sourceHash, snapshotHash })
    .mockResolvedValueOnce(pdf);
  render(<DocumentLibrary />);
  fireEvent.click(await screen.findByText(document.displayName));
  await waitFor(() =>
    expect(mocks.receive).toHaveBeenCalledWith(["C:/cache/server.pdf"], {
      id: document.id,
      sourceHash,
      revision: 3,
    }),
  );
  expect(mocks.cachePdf).toHaveBeenCalledWith(
    "owner-a",
    { id: document.id, displayName: document.displayName, sourceHash: snapshotHash },
    pdf,
  );
  expect(mocks.request).toHaveBeenCalledWith(
    `/documents/${document.id}/recovery/snapshot`,
    {},
    "owner-a",
    "pdf",
  );
});

it("skips upload for restored tabs and downloaded copies", async () => {
  const file = {
    id: "restored",
    path: "C:/cache/old.pdf",
    name: "old.pdf",
    sizeBytes: 100,
  };
  useFileStore.setState({ file, lastImport: null, openedFileId: file.id });
  render(<LibrarySync />);
  await act(async () => {});
  expect(mocks.request).not.toHaveBeenCalled();
});
