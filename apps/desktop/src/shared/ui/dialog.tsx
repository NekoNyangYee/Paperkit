import type { ComponentProps } from "react";
import * as Primitive from "@radix-ui/react-dialog";
import { cn } from "@/shared/lib/utils";
import { ModalFrame } from "./modal-frame";
export const Dialog = Primitive.Root;
export function DialogTitle({ className, ...props }: ComponentProps<typeof Primitive.Title>) {
  return (
    <Primitive.Title
      className={cn("pr-9", className, "text-xl font-bold leading-6 [overflow-wrap:anywhere]")}
      {...props}
    />
  );
}
export const DialogDescription = Primitive.Description;
export const DialogTrigger = Primitive.Trigger;
export function DialogContent(props: Omit<ComponentProps<typeof ModalFrame>, "alert">) {
  return <ModalFrame {...props} />;
}
