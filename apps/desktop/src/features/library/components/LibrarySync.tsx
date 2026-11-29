import { useEffect } from "react";
import { useAuthStore } from "@/features/auth/model/auth-store";
import { useFileStore } from "@/features/file-input/model/file-store";
import { rememberDocument } from "../model/remember-document";

// Restored tabs and downloaded server copies already have their own opening history.
export function LibrarySync() {
  const owner = useAuthStore((s) => s.session?.user.id);
  const accessToken = useAuthStore((s) => s.session?.access_token);
  const file = useFileStore((s) => s.lastImport);
  const scopeOwner = useFileStore((s) => s.scopeOwner);
  const ready = useFileStore((s) => s.ready);
  useEffect(() => {
    if (!owner || owner !== scopeOwner || !ready || !file) return;
    void rememberDocument(owner, file);
  }, [owner, accessToken, file, scopeOwner, ready]);
  return null;
}
