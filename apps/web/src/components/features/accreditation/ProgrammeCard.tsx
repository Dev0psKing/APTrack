"use client";

import Link from "next/link";
import { useId, useState, type ReactNode } from "react";

import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Button,
  buttonClasses,
  type ButtonSize,
  type ButtonVariant,
} from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ChevronRightIcon, UsersIcon } from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { TableContainer } from "@/components/ui/table";
import { cn } from "@/lib/ui/cn";
import { pluralise } from "@/lib/ui/format";

import { GapDrillDown } from "./GapDrillDown";
import { MissingDataNotice } from "./MissingDataNotice";
import { SyntheticBadge } from "./SyntheticBadge";
import {
  formatMetricValue,
  isMissingMetric,
  isEmptyProgramme,
  isStaffingEmptyGap,
  normalizeReadinessGap,
} from "./format";
import type {
  MetricValue,
  ProgrammeCardProps,
  ReadinessGap,
} from "./types";

const KNOWN_METRICS = new Set([
  "phd_pct",
  "sl_ratio",
  "student_staff_ratio",
]);

function metricSuffix(gap: ReadinessGap): string {
  if (gap.unit !== undefined && gap.unit !== null) return gap.unit;
  return gap.metric === "phd_pct" || gap.metric === "sl_ratio" ? "%" : "";
}

function ActionHref({
  href,
  variant,
  size,
  children,
}: {
  href: string;
  variant: ButtonVariant;
  size: ButtonSize;
  children: ReactNode;
}) {
  const className = buttonClasses({ variant, size });

  if (href.startsWith("/")) {
    return (
      <Link href={href} className={className}>
        {children}
      </Link>
    );
  }

  return (
    <a href={href} className={className}>
      {children}
    </a>
  );
}

function BenchmarkValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium tabular-nums text-ink">
        <span>{value}</span>
        <SyntheticBadge />
      </dd>
    </div>
  );
}

function MetricStaticRow({ label, value }: { label: string; value: string }) {
  return (
    <li className="flex items-center justify-between gap-3 px-2 py-3">
      <span className="text-[13px] font-medium text-ink">{label}</span>
      <span className="text-right text-[13px] tabular-nums text-ink">
        {value}
      </span>
    </li>
  );
}

function GapMetricRow({
  gap,
  fallbackLabel,
  onOpen,
}: {
  gap: ReadinessGap;
  fallbackLabel?: string;
  onOpen: () => void;
}) {
  const label = gap.label.trim() || fallbackLabel || "Compliance gap";
  const suffix = metricSuffix(gap);
  const description =
    gap.message?.trim() ||
    `Actual ${formatMetricValue(gap.actual, suffix)}; threshold ${formatMetricValue(
      gap.required,
      suffix,
      "Not configured",
    )}`;

  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-haspopup="dialog"
        className="group flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-2 py-3 text-left transition-colors duration-150 hover:bg-ink/5"
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[13px] font-medium text-ink">
            {label}
            <span className="sr-only">. Compliance gap detected</span>
          </span>
          <span className="text-xs text-ink-muted">{description}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <Badge variant="danger">Gap</Badge>
          <ChevronRightIcon className="size-4 text-ink-muted transition-transform duration-150 group-hover:translate-x-0.5" />
        </span>
      </button>
    </li>
  );
}

/**
 * Programme accreditation readiness card.
 *
 * Every threshold arrives from the API response and carries a SYNTHETIC badge.
 * Missing student-staff data is stated as missing instead of being rendered as
 * zero, and a programme with no staff shows an empty state rather than a
 * compliance percentage. Gap rows open the slide-over with counted staff,
 * the source reference from the policy format, and the original document link.
 */
export function ProgrammeCard({
  programme,
  role,
  error,
  className,
  onRetry,
  onAssignStaff,
  assignStaffHref,
  onContactAdministrator,
  contactAdministratorHref,
  roadmapHref,
}: ProgrammeCardProps) {
  const [selectedGap, setSelectedGap] = useState<ReadinessGap | null>(null);
  const id = useId();
  const metricsHeadingId = `${id}-metrics`;
  const benchmarkHeadingId = `${id}-benchmarks`;
  const programmeName =
    programme?.programme_name?.trim() ||
    programme?.programme_code?.trim() ||
    "Programme readiness";

  if (error) {
    return (
      <Card className={cn("w-full", className)}>
        <CardHeader>
          <CardTitle>{programmeName}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Alert tone="danger" title="Programme readiness could not be loaded">
            <p>{error}</p>
          </Alert>
          {onRetry ? (
            <div>
              <Button variant="outline" size="sm" onClick={onRetry}>
                Try again
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>
    );
  }

  if (!programme) {
    return (
      <Card className={cn("w-full", className)}>
        <CardHeader>
          <CardTitle>Programme readiness</CardTitle>
        </CardHeader>
        <CardContent>
          <Alert tone="danger" title="Programme data is not available">
            <p>
              The backend returned no programme record. Try again or contact your
              administrator.
            </p>
          </Alert>
        </CardContent>
      </Card>
    );
  }

  const emptyProgramme = isEmptyProgramme(programme);
  const rawGaps = Array.isArray(programme.gaps) ? programme.gaps : [];

  const normalisedGaps = rawGaps
    .filter((gap) => !isStaffingEmptyGap(gap))
    .map((gap, index) => normalizeReadinessGap(gap, programme, index));

  const gapByMetric = new Map<string, ReadinessGap>();
  const extraGaps: ReadinessGap[] = [];

  for (const gap of normalisedGaps) {
    if (KNOWN_METRICS.has(gap.metric)) {
      if (!gapByMetric.has(gap.metric)) gapByMetric.set(gap.metric, gap);
    } else {
      extraGaps.push(gap);
    }
  }

  const phdActual: MetricValue = programme.phd_pct_actual ?? programme.phd_pct;
  const slActual: MetricValue = programme.sl_ratio_actual ?? programme.sl_ratio;
  const ratioValue: MetricValue = programme.student_staff_ratio;
  const ratioMissing = isMissingMetric(ratioValue);
  const phdGap = gapByMetric.get("phd_pct");
  const slGap = gapByMetric.get("sl_ratio");
  const ratioGap = gapByMetric.get("student_staff_ratio");

  const staffCount =
    typeof programme.staff_count === "number" &&
    Number.isFinite(programme.staff_count) &&
    programme.staff_count > 0
      ? programme.staff_count
      : null;

  const emptyAction =
    role === "faculty" ? (
      onContactAdministrator ? (
        <Button
          variant="outline"
          size="sm"
          onClick={onContactAdministrator}
        >
          Contact Administrator
        </Button>
      ) : contactAdministratorHref ? (
        <ActionHref
          href={contactAdministratorHref}
          variant="outline"
          size="sm"
        >
          Contact Administrator
        </ActionHref>
      ) : (
        <Button variant="outline" size="sm" disabled>
          Contact Administrator
        </Button>
      )
    ) : onAssignStaff ? (
      <Button variant="primary" size="sm" onClick={onAssignStaff}>
        Assign Staff
      </Button>
    ) : assignStaffHref ? (
      <ActionHref href={assignStaffHref} variant="primary" size="sm">
        Assign Staff
      </ActionHref>
    ) : (
      <Button variant="primary" size="sm" disabled>
        Assign Staff
      </Button>
    );

  return (
    <>
      <Card className={cn("w-full overflow-hidden", className)}>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-ink-muted">
                Programme readiness
              </p>
              <CardTitle className="mt-0.5 break-words">
                {programmeName}
              </CardTitle>
              {programme.department_name ? (
                <CardDescription>{programme.department_name}</CardDescription>
              ) : null}
            </div>
            {staffCount !== null ? (
              <Badge variant="neutral" className="shrink-0">
                {staffCount} {pluralise(staffCount, "staff member")}
              </Badge>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {emptyProgramme ? (
            <EmptyState
              icon={<UsersIcon className="size-5" />}
              title="No staff assigned"
              description="No staff are currently assigned to this programme, so compliance against benchmark thresholds cannot be calculated."
              action={emptyAction}
            />
          ) : (
            <section
              aria-labelledby={metricsHeadingId}
              className="flex flex-col gap-2"
            >
              <h3
                id={metricsHeadingId}
                className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted"
              >
                Current position
              </h3>
              <ul className="flex flex-col divide-y divide-line">
                {phdGap ? (
                  <GapMetricRow
                    gap={phdGap}
                    fallbackLabel="PhD-qualified staff"
                    onOpen={() => setSelectedGap(phdGap)}
                  />
                ) : (
                  <MetricStaticRow
                    label="PhD-qualified staff"
                    value={formatMetricValue(phdActual, "%")}
                  />
                )}

                {slGap ? (
                  <GapMetricRow
                    gap={slGap}
                    fallbackLabel="SL ratio"
                    onOpen={() => setSelectedGap(slGap)}
                  />
                ) : (
                  <MetricStaticRow
                    label="SL ratio"
                    value={formatMetricValue(slActual, "%")}
                  />
                )}

                {ratioMissing ? null : ratioGap ? (
                  <GapMetricRow
                    gap={ratioGap}
                    fallbackLabel="Student-staff ratio"
                    onOpen={() => setSelectedGap(ratioGap)}
                  />
                ) : (
                  <MetricStaticRow
                    label="Student-staff ratio"
                    value={formatMetricValue(ratioValue)}
                  />
                )}

                {extraGaps.map((gap) => (
                  <GapMetricRow
                    key={gap.id}
                    gap={gap}
                    onOpen={() => setSelectedGap(gap)}
                  />
                ))}
              </ul>
              {normalisedGaps.length > 0 ? (
                <p className="text-xs text-ink-muted">
                  Select a gap to see the staff counted and the source reference.
                </p>
              ) : null}
            </section>
          )}

          {ratioMissing ? (
            <MissingDataNotice roadmapHref={roadmapHref} />
          ) : null}

          <section
            aria-labelledby={benchmarkHeadingId}
            className="flex flex-col gap-2 rounded-md border border-line bg-surface-raised p-3"
          >
            <h3
              id={benchmarkHeadingId}
              className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted"
            >
              Benchmark thresholds
            </h3>
            <dl className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <BenchmarkValue
                label="PhD-qualified staff threshold"
                value={formatMetricValue(
                  programme.phd_pct_required,
                  "%",
                  "Not configured",
                )}
              />
              <BenchmarkValue
                label="SL ratio threshold"
                value={formatMetricValue(
                  programme.sl_ratio_required,
                  "%",
                  "Not configured",
                )}
              />
            </dl>
          </section>
        </CardContent>
      </Card>

      <GapDrillDown
        gap={selectedGap}
        open={selectedGap !== null}
        onOpenChange={(next) => {
          if (!next) setSelectedGap(null);
        }}
      />
    </>
  );
}

/**
 * Dashboard layout wrapper: cards sit side by side from 768px and stack
 * vertically below that breakpoint.
 */
export function ProgrammeCardGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{children}</div>
  );
}

/**
 * Loading skeleton. Mirrors the existing TableContainer row pattern used by
 * the route-level loading state.
 */
export function ProgrammeCardSkeleton() {
  return (
    <Card className="w-full">
      <div aria-busy="true" aria-live="polite">
        <p className="sr-only">Loading programme readiness.</p>
        <CardHeader>
          <Skeleton className="h-3 w-28" />
          <Skeleton className="mt-1 h-5 w-56 max-w-full" />
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
          <TableContainer>
            <div className="flex items-center gap-4 border-b border-line px-3 py-3">
              <Skeleton className="h-3 w-10" />
              <Skeleton className="h-3 w-40" />
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-3 w-20" />
            </div>
            {[0, 1, 2].map((row) => (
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
          </TableContainer>
        </CardContent>
      </div>
    </Card>
  );
}
