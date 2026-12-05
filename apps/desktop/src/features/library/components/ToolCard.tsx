import { useState, type ReactNode } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { EllipsisVertical, Pencil, Trash2 } from "lucide-react";
import { Button, deleteTone } from "@/shared/ui/button";
import type { LibraryTool } from "../lib/api";

export function ToolCard({
  tool,
  kindLabel,
  action,
  preview,
  checked,
  disabled,
  copied,
  onSelect,
  onOpen,
  onEdit,
  onDelete,
}: {
  tool: LibraryTool;
  kindLabel: string;
  action: string;
  preview: ReactNode;
  checked: boolean;
  disabled: boolean;
  copied: boolean;
  onSelect: () => void;
  onOpen: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  return (
    <article
      className={`flex min-w-0 flex-col gap-2 rounded-panel border bg-white p-panel ${checked ? "border-emerald-700" : "border-stone-200"}`}
    >
      <div className="flex items-center justify-between gap-2">
        <input
          type="checkbox"
          className="size-4 accent-emerald-800"
          disabled={disabled}
          checked={checked}
          aria-label={`${tool.name} 선택`}
          onChange={onSelect}
        />
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger asChild>
            <Button
              ref={setAnchor}
              size="icon"
              variant="ghost"
              disabled={disabled}
              aria-label={`${tool.name} 작업`}
            >
              <EllipsisVertical size={16} />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal
            container={anchor?.closest<HTMLElement>('[role="dialog"]') ?? undefined}
          >
            <DropdownMenu.Content
              align="end"
              sideOffset={4}
              className="z-[80] min-w-28 rounded-control border border-stone-200 bg-white p-1 text-sm"
            >
              <DropdownMenu.Item
                onSelect={onEdit}
                className="flex items-center gap-2 rounded px-2 py-1.5 outline-none data-[highlighted]:bg-stone-100"
              >
                <Pencil size={14} /> 수정
              </DropdownMenu.Item>
              <DropdownMenu.Item
                onSelect={onDelete}
                className={`flex items-center gap-2 rounded px-2 py-1.5 outline-none ${deleteTone}`}
              >
                <Trash2 size={14} /> 삭제
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
      <button
        type="button"
        data-tool-id={tool.id}
        aria-label={`${tool.name} ${action}`}
        disabled={disabled}
        onClick={onOpen}
        className="grid min-w-0 gap-1.5 rounded-control text-left focus-visible:outline-emerald-700"
      >
        {preview}
        <span className="truncate text-sm font-medium" title={tool.name}>
          {tool.name}
        </span>
        <span className="text-xs text-stone-500">
          {kindLabel}
          {copied && (
            <span role="status" className="ml-2 text-emerald-800">
              복사됨
            </span>
          )}
        </span>
      </button>
    </article>
  );
}
