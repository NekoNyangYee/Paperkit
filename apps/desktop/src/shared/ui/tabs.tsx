import type { ComponentProps } from "react";
import * as Primitive from "@radix-ui/react-tabs";
import { cn } from "@/shared/lib/utils";

export const Root = Primitive.Root;
export const Content = Primitive.Content;

export function List({ className, ...props }: ComponentProps<typeof Primitive.List>) {
  return (
    <Primitive.List
      className={cn(
        "inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-control bg-stone-200/60 p-1",
        className,
      )}
      {...props}
    />
  );
}

export function Trigger({ className, ...props }: ComponentProps<typeof Primitive.Trigger>) {
  return (
    <Primitive.Trigger
      className={cn(
        "shrink-0 whitespace-nowrap rounded-control border-0 px-3 py-1.5 text-xs text-stone-600 data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:text-stone-900 focus-visible:outline-2 focus-visible:outline-emerald-700",
        className,
      )}
      {...props}
    />
  );
}
