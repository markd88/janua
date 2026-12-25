import { useSearchParams } from "react-router-dom";

/** How many days a page of numbers can show, the last one being today. */
export const PERIODS = [7, 30, 90] as const;
export type Period = (typeof PERIODS)[number];

const DEFAULT_PERIOD = 30 satisfies Period;

/**
 * 7, 30 or 90 days from `?days=`, else 30, so that a reload brings the period back. A change replaces the address and
 * keeps its other parts.
 */
export function usePeriod(): { days: Period; setDays: (days: Period) => void } {
  const [params, setParams] = useSearchParams();
  const days = PERIODS.find((period) => String(period) === params.get("days")) ?? DEFAULT_PERIOD;

  function setDays(next: Period): void {
    const changed = new URLSearchParams(params);
    if (next === DEFAULT_PERIOD) changed.delete("days");
    else changed.set("days", String(next));
    setParams(changed, { replace: true });
  }

  return { days, setDays };
}
