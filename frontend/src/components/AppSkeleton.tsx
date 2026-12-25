export function AppSkeleton() {
  return (
    <div className="flex min-h-screen bg-bg text-text">
      {/* Sidebar Skeleton */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-border bg-surface p-4 lg:flex">
        <div className="mb-6 flex items-center gap-3">
          <div className="h-10 w-10 animate-pulse rounded-xl bg-surface-2" />
          <div className="space-y-2 flex-1">
            <div className="h-3.5 w-24 animate-pulse rounded bg-surface-2" />
            <div className="h-2.5 w-20 animate-pulse rounded bg-surface-2" />
          </div>
        </div>
        <div className="space-y-2.5">
          {[...Array(7)].map((_, i) => (
            <div
              key={i}
              className="h-9 w-full animate-pulse rounded-lg bg-surface-2"
            />
          ))}
        </div>
        <div className="mt-auto space-y-2">
          <div className="h-14 w-full animate-pulse rounded-lg bg-surface-2" />
          <div className="h-12 w-full animate-pulse rounded-lg bg-surface-2" />
        </div>
      </aside>

      {/* Main Content Skeleton */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="flex h-16 items-center justify-between border-b border-border bg-surface px-6">
          <div className="h-4 w-36 animate-pulse rounded bg-surface-2" />
          <div className="flex items-center gap-3">
            <div className="h-7 w-28 animate-pulse rounded-full bg-surface-2" />
            <div className="h-8 w-8 animate-pulse rounded-lg bg-surface-2" />
            <div className="h-8 w-24 animate-pulse rounded-lg bg-surface-2" />
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 p-6">
          {/* Hero Skeleton */}
          <div className="h-28 w-full animate-pulse rounded-2xl border border-border bg-surface" />

          {/* Stat Cards Skeleton */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[...Array(4)].map((_, i) => (
              <div
                key={i}
                className="h-28 animate-pulse rounded-xl border border-border bg-surface p-5"
              >
                <div className="h-3 w-24 rounded bg-surface-2" />
                <div className="mt-4 h-7 w-16 rounded bg-surface-2" />
              </div>
            ))}
          </div>

          {/* Cards Grid Skeleton */}
          <div className="grid gap-4 md:grid-cols-2">
            {[...Array(4)].map((_, i) => (
              <div
                key={i}
                className="h-36 animate-pulse rounded-xl border border-border bg-surface p-5"
              >
                <div className="h-4 w-40 rounded bg-surface-2" />
                <div className="mt-3 h-3 w-full rounded bg-surface-2" />
                <div className="mt-2 h-3 w-2/3 rounded bg-surface-2" />
              </div>
            ))}
          </div>
        </main>
      </div>
    </div>
  );
}
