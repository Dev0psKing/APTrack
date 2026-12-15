type Status = {
  label: string;
  state: "done" | "pending" | "blocked";
  detail: string;
};

const STATUS: Status[] = [
  {
    label: "Contracts",
    state: "done",
    detail:
      "Architecture, permissions, policy format and extraction contracts are accepted.",
  },
  {
    label: "Database",
    state: "blocked",
    detail:
      "Not connected. Tenant isolation and the audit chain cannot be proven until the local stack runs.",
  },
  {
    label: "Theme",
    state: "done",
    detail:
      "Resolved on the server from a cookie, light by default, with contrast clamping.",
  },
];

const STATE_STYLE: Record<Status["state"], string> = {
  done: "text-success",
  pending: "text-warning",
  blocked: "text-danger",
};

const STATE_LABEL: Record<Status["state"], string> = {
  done: "Done",
  pending: "Pending",
  blocked: "Blocked",
};

const CHART_SWATCHES = [
  { label: "Chart token 1", className: "bg-chart-1" },
  { label: "Chart token 2", className: "bg-chart-2" },
  { label: "Chart token 3", className: "bg-chart-3" },
  { label: "Chart token 4", className: "bg-chart-4" },
  { label: "Chart token 5", className: "bg-chart-5" },
  { label: "Chart token 6", className: "bg-chart-6" },
] as const;

export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-12 px-6 py-16">
      <header className="flex flex-col gap-4">
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-ink-muted">
          Sovereign edition
        </p>
        <h1 className="text-balance text-4xl font-semibold tracking-tight text-ink sm:text-5xl">
          APTrack
        </h1>
        <p className="max-w-prose text-pretty text-lg leading-relaxed text-ink-muted">
          Staff governance and accreditation readiness for Nigerian universities.
          Every figure traceable to a record, every critical action in a tamper-evident
          audit log.
        </p>
      </header>

      <section
        aria-labelledby="build-status"
        className="rounded-lg border border-line bg-surface p-6"
      >
        <h2
          id="build-status"
          className="text-sm font-semibold tracking-tight text-ink"
        >
          Build status
        </h2>
        <ul className="mt-4 flex flex-col divide-y divide-line">
          {STATUS.map((item) => (
            <li
              key={item.label}
              className="flex flex-col gap-1 py-4 first:pt-0 last:pb-0 sm:flex-row sm:gap-6"
            >
              <div className="flex w-40 shrink-0 items-baseline justify-between gap-3 sm:justify-start">
                <span className="text-sm font-medium text-ink">{item.label}</span>
                <span
                  className={`text-xs font-medium uppercase tracking-wide ${STATE_STYLE[item.state]}`}
                >
                  {STATE_LABEL[item.state]}
                </span>
              </div>
              <p className="text-sm leading-relaxed text-ink-muted">{item.detail}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="token-proof" className="flex flex-col gap-3">
        <h2 id="token-proof" className="text-sm font-semibold tracking-tight text-ink">
          Resolved tokens
        </h2>
        <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
          Six chart tokens derived from the active accent hue. They exist to prove the
          theme pipeline carries a full ramp, not to represent data yet.
        </p>
        <ul className="flex flex-wrap gap-2">
          {CHART_SWATCHES.map((swatch) => (
            <li
              key={swatch.className}
              className={`h-10 w-10 rounded-md ring-1 ring-line ${swatch.className}`}
            >
              <span className="sr-only">{swatch.label}</span>
            </li>
          ))}
        </ul>
      </section>

      <footer className="mt-auto border-t border-line pt-6">
        <p className="text-xs leading-relaxed text-ink-muted">
          Synthetic data only. No real staff records, no real institutional documents, no
          implied endorsement from any named university.
        </p>
      </footer>
    </main>
  );
}
