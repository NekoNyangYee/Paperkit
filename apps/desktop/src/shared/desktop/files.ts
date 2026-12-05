import { invoke, isTauri } from "@tauri-apps/api/core";
import { userErrorMessage, type ErrorContext } from "@/shared/lib/errors";

export interface CloudDocument {
  id: string;
  sourceHash: string;
  revision: number;
}
export interface FileInfo {
  cloud?: CloudDocument;
  id: string;
  path: string;
  name: string;
  sizeBytes: number;
}

export function isDesktop(): boolean {
  return isTauri();
}

export function errorMessage(cause: unknown, context: ErrorContext = "file"): string {
  return userErrorMessage(cause, context);
}

function parseFile(result: unknown): FileInfo {
  if (
    typeof result !== "object" ||
    result === null ||
    !("id" in result) ||
    typeof result.id !== "string" ||
    !("path" in result) ||
    typeof result.path !== "string" ||
    !("name" in result) ||
    typeof result.name !== "string" ||
    !("sizeBytes" in result) ||
    typeof result.sizeBytes !== "number" ||
    !Number.isSafeInteger(result.sizeBytes) ||
    result.sizeBytes <= 0
  )
    throw new Error("파일 정보 응답이 올바르지 않습니다.");
  return { id: result.id, path: result.path, name: result.name, sizeBytes: result.sizeBytes };
}

export interface SelectionSnapshot {
  revision: number;
  file: FileInfo | null;
  error: string | null;
}

async function selectionCommand(
  command: string,
  args?: Record<string, unknown>,
): Promise<SelectionSnapshot> {
  const result = await invoke<unknown>(command, args);
  if (
    typeof result !== "object" ||
    result === null ||
    !("revision" in result) ||
    typeof result.revision !== "number" ||
    !Number.isSafeInteger(result.revision) ||
    result.revision < 0 ||
    !("file" in result)
  ) {
    throw new Error("파일 선택 상태 응답이 올바르지 않습니다.");
  }
  if (!("error" in result)) throw new Error("파일 선택 오류 응답이 올바르지 않습니다.");
  return {
    revision: result.revision,
    file: result.file === null ? null : parseFile(result.file),
    error: result.error === null ? null : errorMessage(result.error),
  };
}

export const synchronizeSelection = () => selectionCommand("synchronize_selection");
export const inspectFile = (paths: string[], revision: number) =>
  selectionCommand("receive_file_input", { paths, revision });
export const clearSelection = (revision: number) =>
  selectionCommand("clear_selection", { revision });
export const closeFile = (fileId: string) => invoke<void>("close_file", { fileId });

export const readImportPdf = (fileId: string) => invoke<ArrayBuffer>("read_import_pdf", { fileId });

export function encodeHeader(value: string) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(value)));
}

export function cacheLibraryPdf(
  owner: string,
  document: { id: string; displayName: string; sourceHash: string },
  bytes: ArrayBuffer,
) {
  return invoke<string>("cache_library_pdf", new Uint8Array(bytes), {
    headers: {
      "x-owner": owner,
      "x-document": document.id,
      "x-name": encodeHeader(document.displayName),
      "x-hash": document.sourceHash,
    },
  });
}
