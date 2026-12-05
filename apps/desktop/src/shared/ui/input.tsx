import { useRef, type ComponentProps } from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/shared/lib/utils";
export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "flex h-9 w-full min-w-0 rounded-md border border-stone-200 bg-white px-3 py-1 text-sm outline-none transition-shadow file:mr-3 file:border-0 file:bg-transparent file:text-xs file:font-medium focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-40",
        className,
      )}
      {...props}
    />
  );
}
export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        "flex min-h-16 w-full rounded-md border border-stone-200 bg-white px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-40",
        className,
      )}
      {...props}
    />
  );
}

export function SearchInput({
  value,
  onValueChange,
  className,
  disabled,
  ...props
}: Omit<ComponentProps<"input">, "type" | "value" | "onChange"> & {
  value: string;
  onValueChange: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="relative">
      <Search
        size={15}
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400"
      />
      <Input
        {...props}
        ref={input}
        type="search"
        value={value}
        disabled={disabled}
        className={cn("pl-9 pr-8 [&::-webkit-search-cancel-button]:appearance-none", className)}
        onChange={(event) => onValueChange(event.target.value)}
      />
      {value && (
        <button
          type="button"
          aria-label="검색어 지우기"
          disabled={disabled}
          className="absolute right-1 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-control text-stone-500 hover:bg-stone-100 focus-visible:outline-emerald-700"
          onClick={() => {
            onValueChange("");
            input.current?.focus();
          }}
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
