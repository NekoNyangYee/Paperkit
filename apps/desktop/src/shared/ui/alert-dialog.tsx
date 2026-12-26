// shadcn/ui Radix composition, styled for Paperkit (manual installation).
import type { ComponentProps } from "react";
import * as Primitive from "@radix-ui/react-alert-dialog";
import { Button } from "./button";
import { cn } from "@/shared/lib/utils";

import { ModalFrame } from "./modal-frame";
export const AlertDialog = Primitive.Root;
export function AlertDialogTitle({ className, ...props }: ComponentProps<typeof Primitive.Title>) {
  return (
    <Primitive.Title
      className={cn("text-xl font-bold leading-6 [overflow-wrap:anywhere]", className)}
      {...props}
    />
  );
}
export function AlertDialogDescription(props: ComponentProps<typeof Primitive.Description>) {
  return (
    <Primitive.Description
      className="mt-3 whitespace-pre-wrap text-[15px] leading-[19px] text-stone-600 [overflow-wrap:anywhere]"
      {...props}
    />
  );
}
export function AlertFooter({
  children,
  cancel = "취소",
}: {
  children?: React.ReactNode;
  cancel?: string;
}) {
  return (
    <div className="mt-auto flex flex-wrap justify-end gap-2 pt-6 [&_button]:min-h-[33px] [&_button]:min-w-[57px] [&_button]:text-[13px]">
      <Primitive.Cancel asChild>
        <Button variant={children ? "ghost" : "default"}>{children ? cancel : "확인"}</Button>
      </Primitive.Cancel>
      {children}
    </div>
  );
}
export const AlertDialogAction = Primitive.Action;
export function AlertDialogContent(props: ComponentProps<typeof Primitive.Content>) {
  return <ModalFrame {...props} alert />;
}
