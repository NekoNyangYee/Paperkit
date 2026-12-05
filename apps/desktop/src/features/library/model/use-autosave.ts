import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { FileInfo } from "@/shared/desktop/files";
import { UserFacingError } from "@/shared/lib/errors";
import { useFileStore } from "@/features/file-input/model/file-store";
import { accountIsCurrent, captureAccount } from "@/features/auth/lib/account-scope";
import { saveSnapshot } from "../lib/recovery";
import { rememberDocument } from "./remember-document";

export const AUTOSAVE_DELAY = 3000;
type Result = { revision: number; phase: "saving" | "saved" | "error"; message?: string };

export function useAutosave(
  file: FileInfo,
  owner: string | undefined,
  revision: number,
  immediate: boolean,
) {
  const [result, setResult] = useState<Result | null>(null);
  const [retryRevision, setRetryRevision] = useState<{ revision: number } | null>(null);
  const chain = useRef(Promise.resolve());
  const serverRevision = useRef(file.cloud?.revision ?? 0);
  const acknowledged = useRef(0);
  const latestFile = useRef(file);
  latestFile.current = file;
  useEffect(() => {
    if (!owner || !revision || revision <= acknowledged.current) return;
    const scope = captureAccount(owner);
    let current = true;
    const timer = setTimeout(
      () => {
        chain.current = chain.current.then(async () => {
          if (!current || !accountIsCurrent(scope)) return;
          setResult({ revision, phase: "saving" });
          try {
            const file = latestFile.current;
            let cloud = file.cloud;
            if (!cloud) {
              const original = await rememberDocument(owner, file);
              if (!original?.sourceHash)
                throw new UserFacingError("원본을 문서함에 보관한 뒤 다시 시도해 주세요.");
              cloud = { id: original.id, sourceHash: original.sourceHash, revision: 0 };
              if (!current || !accountIsCurrent(scope)) return;
              useFileStore.getState().bindCloud(file.id, cloud);
            }
            const bytes = await invoke<ArrayBuffer>("edited_pdf_snapshot", {
              fileId: file.id,
              revision,
            });
            if (!current || !accountIsCurrent(scope)) return;
            serverRevision.current = await saveSnapshot(
              owner,
              cloud,
              serverRevision.current,
              bytes,
            );
            acknowledged.current = revision;
            if (current) setResult({ revision, phase: "saved" });
          } catch (cause) {
            if (current && accountIsCurrent(scope))
              setResult({
                revision,
                phase: "error",
                message:
                  cause instanceof UserFacingError
                    ? cause.message
                    : "서버 연결을 확인하고 다시 시도해 주세요.",
              });
          }
        });
      },
      immediate || retryRevision?.revision === revision ? 0 : AUTOSAVE_DELAY,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [owner, file.id, revision, retryRevision, immediate]);

  const status = revision && result?.revision === revision ? result : null;
  return {
    status,
    retry: () => {
      setResult(null);
      setRetryRevision({ revision });
    },
  };
}
