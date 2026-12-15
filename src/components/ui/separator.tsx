import { cn } from "@/lib/ui/cn";

export function Separator({
  className,
  orientation = "horizontal",
}: {
  className?: string;
  orientation?: "horizontal" | "vertical";
}) {
  if (orientation === "vertical") {
    return (
      <span
        role="separator"
        aria-orientation="vertical"
        className={cn("inline-block h-4 w-px bg-line", className)}
      />
    );
  }

  return (
    <hr
      className={cn("border-0 border-t border-line", className)}
      aria-orientation="horizontal"
    />
  );
}
