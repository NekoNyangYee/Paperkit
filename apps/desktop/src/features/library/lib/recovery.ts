import { libraryRequest } from "./api";
import { cacheLibraryPdf, type CloudDocument } from "@/shared/desktop/files";
import { accountIsCurrent, captureAccount } from "@/features/auth/lib/account-scope";
import { UserFacingError } from "@/shared/lib/errors";

export interface Recovery {
  sourceHash: string;
  snapshotHash: string;
  revision: number;
}

export async function saveSnapshot(
  owner: string,
  cloud: CloudDocument,
  expectedRevision: number,
  bytes: ArrayBuffer,
) {
  const scope = captureAccount(owner);
  const endpoint = `/documents/${cloud.id}/recovery`;
  const query = new URLSearchParams({
    expectedRevision: String(expectedRevision),
    sourceHash: cloud.sourceHash,
  });
  let saved: Recovery | null;
  try {
    saved = await libraryRequest<Recovery>(
      endpoint + "/snapshot?" + query,
      {
        method: "PUT",
        headers: { "Content-Type": "application/pdf" },
        body: bytes,
      },
      owner,
    );
  } catch (error) {
    if (!accountIsCurrent(scope)) throw error;
    // A response can be lost after commit. Recognize only this exact snapshot.
    saved = await libraryRequest<Recovery | null>(endpoint, {}, owner).catch(() => null);
    if (saved?.revision !== expectedRevision + 1) throw error;
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if (Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join("") !== saved.snapshotHash)
      throw error;
  }
  if (saved?.sourceHash !== cloud.sourceHash || saved.revision !== expectedRevision + 1)
    throw new UserFacingError("서버의 저장 결과를 확인하지 못했어요.");
  return saved.revision;
}

export async function downloadDocument(owner: string, base: CloudDocument, displayName: string) {
  const scope = captureAccount(owner);
  const endpoint = `/documents/${base.id}`;
  const recovery = await libraryRequest<Recovery | null>(endpoint + "/recovery", {}, owner);
  if (
    recovery &&
    (recovery.sourceHash !== base.sourceHash ||
      !Number.isSafeInteger(recovery.revision) ||
      recovery.revision < 1)
  )
    throw new UserFacingError("편집본의 원본 정보를 확인할 수 없습니다.");
  const bytes = await libraryRequest<ArrayBuffer>(
    endpoint + (recovery ? "/recovery/snapshot" : "/original"),
    {},
    owner,
    "pdf",
  );
  if (!accountIsCurrent(scope)) throw new UserFacingError("계정이 변경되었습니다.");
  const path = await cacheLibraryPdf(
    owner,
    { id: base.id, displayName, sourceHash: recovery?.snapshotHash ?? base.sourceHash },
    bytes,
  );
  return { path, cloud: { ...base, revision: recovery?.revision ?? 0 } };
}
