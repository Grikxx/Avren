import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 select-none",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground shadow hover:bg-primary/80",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground shadow hover:bg-destructive/80",
        outline: "text-foreground border-border",
        tbd: "border-primary/40 bg-primary/10 text-primary dark:text-primary font-mono tracking-wider shadow-sm uppercase backdrop-blur-xs",
        live: "border-emerald-500/40 bg-emerald-500/10 text-emerald-500 dark:text-emerald-400 font-bold uppercase tracking-wider animate-pulse",
        platform: "border-violet-500/30 bg-violet-500/10 text-violet-400 text-[10px] font-medium tracking-wide",
      },
      size: {
        default: "text-xs px-2.5 py-0.5",
        sm: "text-[10px] px-1.5 py-0.2",
        lg: "text-sm px-3 py-1",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, size, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant, size }), className)} {...props} />
  )
}

export { Badge, badgeVariants }
