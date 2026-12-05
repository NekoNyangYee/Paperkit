import { LoaderCircle } from "lucide-react";

export function LoadingStatus({ children }: { children: string }) {
  return (
    <div
      role="status"
      className="flex min-h-24 w-full items-center justify-center gap-1.5 text-xs text-stone-600"
    >
      <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />
      <span>{children}</span>
    </div>
  );
}
