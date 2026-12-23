'use client';

import { useState } from 'react';
import { niceMax } from '@/lib/format';

export interface ChartSeries {
  key: string;
  label: string;
  /** A class in globals.css: placed, failed, good, shipped, wait. */
  tone: string;
}

/**
 * Stacked bars with a scale on the left, a legend, and the exact numbers of the bar under the
 * pointer (or keyboard focus) written out above the chart.
 */
export function BarChart({
  points,
  series,
  height = 140,
  label,
  axis,
}: {
  points: { label: string; values: Record<string, number> }[];
  series: ChartSeries[];
  height?: number;
  label: string;
  axis?: [string, string];
}) {
  const [hover, setHover] = useState<number | null>(null);
  const totals = points.map((p) => series.reduce((s, x) => s + (p.values[x.key] ?? 0), 0));
  const top = niceMax(Math.max(0, ...totals));
  const shown = hover === null ? null : points[hover];
  return (
    <div className="chart">
      <div className="chart-readout small" aria-live="off">
        {shown ? (
          <>
            <strong>{shown.label}</strong>
            {series.map((s) => (
              <span key={s.key}>
                <i className={`swatch ${s.tone}`} aria-hidden="true" /> {s.label}: {shown.values[s.key] ?? 0}
              </span>
            ))}
          </>
        ) : (
          <span className="muted">Point at a bar for its numbers.</span>
        )}
      </div>
      <div className="chart-body">
        <div className="chart-scale num" aria-hidden="true" style={{ height }}>
          <span>{top}</span>
          <span>{top % 2 === 0 ? top / 2 : ''}</span>
          <span>0</span>
        </div>
        <div className="chart-bars" role="img" aria-label={label} style={{ height }} onMouseLeave={() => setHover(null)}>
          <span className="chart-grid" style={{ bottom: height / 2 }} aria-hidden="true" />
          {points.map((p, i) => (
            <div key={i} className="chart-col" data-active={hover === i} onMouseEnter={() => setHover(i)} title={`${p.label}: ${series.map((s) => `${s.label} ${p.values[s.key] ?? 0}`).join(', ')}`}>
              {series.map((s) => {
                const v = p.values[s.key] ?? 0;
                return v > 0 ? <span key={s.key} className={`seg ${s.tone}`} style={{ height: Math.max(2, Math.round((v / top) * height)) }} /> : null;
              })}
            </div>
          ))}
        </div>
      </div>
      {axis && (
        <div className="axis">
          <span>{axis[0]}</span>
          <span>{axis[1]}</span>
        </div>
      )}
      <div className="legend small">
        {series.map((s) => (
          <span key={s.key}>
            <i className={`swatch ${s.tone}`} aria-hidden="true" /> {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}
