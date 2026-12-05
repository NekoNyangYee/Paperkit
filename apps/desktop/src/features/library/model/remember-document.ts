import { readImportPdf, encodeHeader, type FileInfo } from "@/shared/desktop/files";
import {
  captureAccount,
  accountIsCurrent,
  onAccountChange,
} from "@/features/auth/lib/account-scope";
import { libraryRequest, type LibraryDocument } from "../lib/api";
import { useDocumentStatus } from "./document-status";
import { UserFacingError, userErrorMessage } from "@/shared/lib/errors";

// One successful registration per actual file-open, shared by StrictMode mounts,
// tab activation and token rotations. Never persist guest metadata.
const openings = new Map<string, Promise<LibraryDocument | undefined>>();
const unsubscribe = onAccountChange(() => openings.clear());
import.meta.hot?.dispose(() => {
  unsubscribe();
  openings.clear();
});
export function rememberDocument(
  owner: string,
  file: FileInfo,
): Promise<LibraryDocument | undefined> {
  const scope = captureAccount(owner);
  const key = JSON.stringify([scope.generation, owner, file.id, file.path, file.sizeBytes]);
  const previous = openings.get(key);
  if (previous) return previous;
  const pending = (async () => {
    if (file.sizeBytes > 32 * 1024 * 1024)
      throw new UserFacingError(
        "32 MiB를 초과해 이 PDF를 문서함에 보관할 수 없어요. 로컬에서 편집할 수 있습니다.",
      );
    const bytes = await readImportPdf(file.id);
    if (!accountIsCurrent(scope)) return;
    return libraryRequest<LibraryDocument>(
      "/library/import",
      {
        method: "POST",
        headers: { "Content-Type": "application/pdf", "X-Paperkit-Path": encodeHeader(file.path) },
        body: bytes,
      },
      owner,
    );
  })()
    .then((document) => {
      if (accountIsCurrent(scope))
        useDocumentStatus.setState((state) => ({
          owner,
          error: null,
          retry: null,
          revision: state.revision + 1,
        }));
      return document;
    })
    .catch((cause) => {
      if (openings.get(key) === pending) openings.delete(key);
      if (accountIsCurrent(scope))
        useDocumentStatus.setState({
          owner,
          error: userErrorMessage(cause, "library"),
          retry: () => void rememberDocument(owner, file),
        });
      return undefined;
    });
  openings.set(key, pending);
  if (openings.size > 256) openings.delete(openings.keys().next().value!);
  return pending;
}
