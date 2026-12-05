import type { ComponentProps } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/shared/lib/utils";

export const deleteTone =
  "bg-transparent text-rose-700 hover:bg-rose-100 hover:text-rose-800 data-[highlighted]:bg-rose-100 focus-visible:ring-rose-700";

export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        plain: "",
        default: "bg-emerald-900 text-white hover:bg-emerald-800",
        outline: "border border-stone-200 bg-white hover:bg-stone-100",
        secondary: "bg-stone-100 text-stone-800 hover:bg-stone-200",
        ghost: "text-stone-600 hover:bg-stone-100 hover:text-stone-900",
        destructive: deleteTone,
        edit: "bg-emerald-50 text-emerald-800 hover:bg-emerald-100",
        link: "text-stone-500 underline-offset-4 hover:text-stone-900 hover:underline",
      },
      size: {
        bare: "p-0",
        default: "h-9 px-4 py-2",
        sm: "h-8 gap-1.5 px-3 text-xs",
        icon: "size-8",
        link: "h-auto p-0 text-xs",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);
export function Button({
  className,
  variant,
  size,
  asChild = false,
  type = "button",
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Component = asChild ? Slot : "button";
  return (
    <Component
      type={type}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}
