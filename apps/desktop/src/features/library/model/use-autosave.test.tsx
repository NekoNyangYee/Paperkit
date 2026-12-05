import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAutosave } from "./use-autosave";
import { UserFacingError } from "@/shared/lib/errors";

const mocks = vi.hoisted(() => ({ snapshot: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.snapshot }));
vi.mock("../lib/recovery", () => ({ saveSnapshot: mocks.save }));
vi.mock("./remember-document", () => ({ rememberDocument: vi.fn() }));
vi.mock("@/features/file-input/model/file-store", () => ({ useFileStore: {} }));
vi.mock("@/features/auth/lib/account-scope", () => ({
  captureAccount: () => ({}),
  accountIsCurrent: () => true,
}));
const file = {
  id: "file-1",
  name: "test.pdf",
  path: "test.pdf",
  sizeBytes: 200,
  cloud: { id: "doc", sourceHash: "a".repeat(64), revision: 7 },
};
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
beforeEach(() => {
  vi.useFakeTimers();
  mocks.snapshot.mockReset().mockResolvedValue(new ArrayBuffer(2));
  mocks.save.mockReset().mockImplementation(async (_owner, _cloud, revision) => revision + 1);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("debounces rapid edits and serializes the next save behind the server acknowledgement", async () => {
  let finish!: (revision: number) => void;
  mocks.save.mockImplementationOnce(
    () =>
      new Promise<number>((resolve) => {
        finish = resolve;
      }),
  );
  const view = renderHook(({ revision }) => useAutosave(file, "owner", revision, false), {
    initialProps: { revision: 1 },
  });
  await tick(2000);
  view.rerender({ revision: 2 });
  await tick(2999);
  expect(mocks.snapshot).not.toHaveBeenCalled();
  await tick(1);
  expect(view.result.current.status?.phase).toBe("saving");
  expect(mocks.snapshot).toHaveBeenCalledWith("edited_pdf_snapshot", {
    fileId: file.id,
    revision: 2,
  });
  view.rerender({ revision: 3 });
  await tick(3000);
  expect(mocks.save).toHaveBeenCalledTimes(1);
  await act(async () => finish(8));
  expect(mocks.save.mock.calls.map((call) => call[2])).toEqual([7, 8]);
  expect(view.result.current.status).toEqual({ phase: "saved", revision: 3 });
});

it("keeps failed changes pending for retry and never saves guest edits", async () => {
  mocks.save.mockRejectedValueOnce(new UserFacingError("연결 실패"));
  const view = renderHook(({ owner }: { owner?: string }) => useAutosave(file, owner, 1, false), {
    initialProps: { owner: undefined } as { owner?: string },
  });
  await tick(5000);
  expect(mocks.save).not.toHaveBeenCalled();
  view.rerender({ owner: "owner" });
  await tick(3000);
  expect(view.result.current.status?.phase).toBe("error");
  act(() => view.result.current.retry());
  await tick(0);
  expect(view.result.current.status?.phase).toBe("saved");
  expect(mocks.save.mock.calls.map((call) => call[2])).toEqual([7, 7]);
});
