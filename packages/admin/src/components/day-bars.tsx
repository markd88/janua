import { useId } from "react";
import { formatDay } from "../lib/format-day.js";

/** The height of the drawing in its own units. It is stretched to the size it has on the page. */
const HEIGHT = 100;
/** So that one lead among hundreds can still be seen. */
const LOWEST_BAR = 3;
/** The part of a day's width that its bar takes. */
const BAR_WIDTH = 0.8;

/** Bars per day with their numbers as text and as a table. `null` is a day without a value, which `missing` explains. */
export function DayBars({
  title,
  days,
  format = (value) => value.toLocaleString("en-US"),
  summary,
  missing = { label: "Not known", note: "Grey days are not known." },
}: {
  title: string;
  /** Oldest first. */
  days: Array<{ day: string; value: number | null }>;
  /** How a value is written. Whole numbers unless given. */
  format?: (value: number) => string;
  /** The sentence for screen readers, without the title and the dates. */
  summary: string;
  /** What a day without a value says, and the sentence about such days. */
  missing?: { label: string; note: string };
}) {
  const titleId = useId();
  const first = formatDay(days.at(0)?.day ?? "");
  const last = formatDay(days.at(-1)?.day ?? "");
  const highest = Math.max(0, ...days.map(({ value }) => value ?? 0));
  const barHeight = (value: number) => (value > 0 ? Math.max(LOWEST_BAR, (value / highest) * HEIGHT) : 0);
  const written = (value: number | null) => (value === null ? missing.label : format(value));

  return (
    <figure aria-labelledby={titleId} className="grid min-w-0 grid-cols-1 content-start gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h3 id={titleId} className="font-medium">
          {title}
        </h3>
        <span className="text-muted-foreground tabular-nums">Highest: {format(highest)}</span>
      </div>
      <svg
        role="img"
        aria-label={`${title}, ${first} to ${last}: ${summary}`}
        viewBox={`0 0 ${Math.max(1, days.length)} ${HEIGHT}`}
        preserveAspectRatio="none"
        className="h-28 w-full border-b border-input"
      >
        {days.map(({ day, value }, index) => {
          const height = value === null ? HEIGHT : barHeight(value);
          return (
            <g key={day} className="hover:opacity-70">
              <title>{`${formatDay(day)}: ${written(value)}`}</title>
              {/* The whole height answers to the pointer, also above a low bar. */}
              <rect x={index} y={0} width={1} height={HEIGHT} fill="transparent" />
              <rect
                x={index + (1 - BAR_WIDTH) / 2}
                y={HEIGHT - height}
                width={BAR_WIDTH}
                height={height}
                className={value === null ? "fill-tag-gray-line" : "fill-info"}
              />
            </g>
          );
        })}
      </svg>
      <div className="flex justify-between gap-4 text-[0.8125rem] text-muted-foreground">
        <span>{first}</span>
        <span>{last}</span>
      </div>
      {days.some(({ value }) => value === null) ? (
        <p className="text-[0.8125rem] text-muted-foreground">{missing.note}</p>
      ) : null}
      <details>
        <summary className="w-fit cursor-pointer rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          Show the numbers
        </summary>
        {/* Up to 90 rows. It takes the focus, so that the arrow keys can scroll it. */}
        <div
          role="group"
          aria-label={`${title}: the numbers`}
          tabIndex={0}
          className="mt-2 max-h-72 overflow-y-auto rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
        >
          <table className="w-full tabular-nums">
            <thead className="sticky top-0 bg-muted text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-1.5 font-normal">
                  Day
                </th>
                <th scope="col" className="px-3 py-1.5 text-right font-normal">
                  {title}
                </th>
              </tr>
            </thead>
            <tbody>
              {days.map(({ day, value }) => (
                <tr key={day} className="border-b border-border last:border-0">
                  <th scope="row" className="px-3 py-1 text-left font-normal whitespace-nowrap">
                    {formatDay(day)}
                  </th>
                  <td className="px-3 py-1 text-right">{written(value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
