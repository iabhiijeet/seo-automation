import type { Projection } from "./api";

export function formatUsd(amount: number): string {
  if (amount === 0) return "$0.00";
  if (amount < 0.01) return `$${amount.toFixed(4)}`;
  return `$${amount.toFixed(2)}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0s";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = seconds / 60;
  if (minutes < 60) return `${minutes.toFixed(1)} min`;
  const hours = minutes / 60;
  if (hours < 48) return `${hours.toFixed(1)} h`;
  return `${(hours / 24).toFixed(1)} d`;
}

export interface ProjectionCardView {
  heading: string;
  remainingItems: number;
  costRange: string | null;
  timeEstimate: string | null;
  samplesUsed: number;
  samplesNeeded: number;
  warning: string | null;
}

/** Pure view model for the Dashboard projection card; handles null/insufficient states. */
export function projectionCardView(projection: Projection | null | undefined): ProjectionCardView {
  if (!projection) {
    return {
      heading: "Generation projection",
      remainingItems: 0,
      costRange: null,
      timeEstimate: null,
      samplesUsed: 0,
      samplesNeeded: 5,
      warning: null,
    };
  }
  const base = {
    heading: "Generation projection",
    remainingItems: projection.remainingItems,
    costRange: null as string | null,
    timeEstimate: null as string | null,
    samplesUsed: projection.samplesUsed,
    samplesNeeded: projection.samplesNeeded,
    warning: projection.mockWarning,
  };
  if (!projection.estimate) {
    return {
      ...base,
      warning:
        projection.message ??
        `insufficient data: ${projection.samplesNeeded} more samples needed`,
    };
  }
  return {
    ...base,
    costRange: `${formatUsd(projection.estimate.costUsd.low)} – ${formatUsd(projection.estimate.costUsd.high)} (expected ${formatUsd(projection.estimate.costUsd.expected)})`,
    timeEstimate: `${formatDuration(projection.estimate.seconds.low)} – ${formatDuration(projection.estimate.seconds.high)} (expected ${formatDuration(projection.estimate.seconds.expected)})`,
  };
}
