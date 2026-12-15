import { Skeleton } from "@/components/ui/skeleton";

/**
 * Route-level loading state.
 *
 * The skeletons are `aria-hidden`; the wrapper carries `aria-busy` and one
 * polite status message, so a screen reader hears "loading" once instead of
 * being walked through anonymous boxes.
 */
export default function AppLoading() {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className="flex flex-col gap-6"
    >
      <p className="sr-only">Loading this screen.</p>

      <div className="flex flex-col gap-3 border-b border-line pb-6">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-7 w-64 max-w-full" />
        <Skeleton className="h-4 w-full max-w-xl" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-8 w-40" />
      </div>

      <div className="overflow-hidden rounded-lg border border-line bg-surface">
        <div className="flex items-center gap-4 border-b border-line px-3 py-3">
          <Skeleton className="h-3 w-10" />
          <Skeleton className="h-3 w-40" />
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-3 w-20" />
        </div>
        {[0, 1, 2, 3, 4, 5].map((row) => (
          <div
            key={row}
            className="flex items-center gap-4 border-b border-line px-3 py-3.5 last:border-b-0"
          >
            <Skeleton className="h-3 w-10" />
            <Skeleton className="h-3 flex-1" />
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}
