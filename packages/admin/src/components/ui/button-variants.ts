import { cva } from "class-variance-authority";

/** The look of a button. Use it directly for a link that should look like one. */
// Temporary, only undoes legacy.css: border-0 (in "default") hover:transform-none hover:shadow-sm
export const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl text-sm font-bold whitespace-nowrap shadow-sm transition-colors outline-none hover:transform-none hover:shadow-sm focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "border-0 bg-primary text-primary-foreground hover:bg-primary/90",
        outline: "border border-input bg-white text-foreground hover:bg-muted",
      },
      size: {
        default: "h-11 px-4",
        sm: "h-9 px-3",
        icon: "size-9 p-0",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);
