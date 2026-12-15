import type * as React from "react"
import { cn } from "@/lib/utils"
import { LoaderCircle } from "@keyline-icons/react"

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <LoaderCircle data-slot="spinner" role="status" aria-label="Cargando" className={cn("size-4 motion-safe:animate-spin", className)} {...props} />
  )
}

export { Spinner }
