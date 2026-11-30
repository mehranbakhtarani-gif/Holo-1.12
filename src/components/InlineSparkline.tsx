import React, { useId } from 'react';
import { formatCompactMoney, toPersianDigits } from '../lib/format';
import { CurrencyUnit } from '../types/accounting';

interface InlineSparklineProps {
  /** Chronological series values (e.g. last 6 months) */
  values: number[];
  /** Optional unit for tooltip formatting */
  unit?: CurrencyUnit;
  /** Optional suffix for non-monetary series e.g. 'کیلو' */
  unitSuffix?: string;
  width?: number;
  height?: number;
}

/**
 * Pure helper to bucket dated amounts into the latest 6 chronological Shamsi months.
 */
export function buildSixMonthSeries(
  entries: { date: string; amount: number }[],
  referenceYear?: string
): { values: number[]; labels: string[] } {
  const monthBuckets = new Map<string, number>();
  let latestYm = '';

  for (const item of entries) {
    if (!item.date || item.amount <= 0) continue;
    const parts = item.date.split('/');
    if (parts.length < 2) continue;
    const ym = `${parts[0]}/${parts[1].padStart(2, '0')}`;
    monthBuckets.set(ym, (monthBuckets.get(ym) ?? 0) + item.amount);
    if (ym > latestYm) latestYm = ym;
  }

  let endYear = Number(referenceYear || '1405');
  let endMonth = 12;
  if (latestYm) {
    const [yStr, mStr] = latestYm.split('/');
    const parsedY = Number(yStr);
    const parsedM = Number(mStr);
    if (parsedY > 1300 && parsedM >= 1 && parsedM <= 12) {
      endYear = parsedY;
      endMonth = parsedM;
    }
  }

  const labels: string[] = [];
  const values: number[] = [];
  for (let offset = 5; offset >= 0; offset--) {
    let m = endMonth - offset;
    let y = endYear;
    while (m <= 0) {
      m += 12;
      y -= 1;
    }
    const key = `${y}/${String(m).padStart(2, '0')}`;
    labels.push(key);
    values.push(monthBuckets.get(key) ?? 0);
  }

  return { values, labels };
}

export const InlineSparkline: React.FC<InlineSparklineProps> = ({
  values,
  unit = 'IRR',
  unitSuffix,
  width = 68,
  height = 22,
}) => {
  const gradId = useId();
  const safeValues = values.length >= 2 ? values : [0, 0];
  const max = Math.max(...safeValues, 0);
  const total = safeValues.reduce((s, v) => s + v, 0);

  const half = Math.floor(safeValues.length / 2);
  const firstHalf = safeValues.slice(0, half).reduce((s, v) => s + v, 0);
  const secondHalf = safeValues.slice(half).reduce((s, v) => s + v, 0);

  const trend: 'up' | 'down' | 'flat' =
    total === 0
      ? 'flat'
      : secondHalf > firstHalf * 1.05
        ? 'up'
        : secondHalf < firstHalf * 0.95
          ? 'down'
          : 'flat';

  const strokeColor =
    trend === 'up'
      ? '#10b981'
      : trend === 'down'
        ? '#f43f5e'
        : '#64748b';

  const padX = 2;
  const padY = 3;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const coords = safeValues.map((v, idx) => {
    const x = padX + (idx / Math.max(1, safeValues.length - 1)) * innerW;
    const normalized = max > 0 ? v / max : 0;
    const y = padY + innerH - normalized * innerH;
    return { x, y };
  });

  const linePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPoints = `${padX},${height - padY} ${linePoints} ${(width - padX).toFixed(1)},${height - padY}`;
  const lastPoint = coords[coords.length - 1];

  const totalLabel = unitSuffix
    ? `${toPersianDigits(Math.round(total).toLocaleString('en-US'))} ${unitSuffix}`
    : formatCompactMoney(total, unit);

  const trendLabel =
    trend === 'up' ? 'روند صعودی' : trend === 'down' ? 'روند نزولی' : 'روند باثبات';

  return (
    <div
      title={`روند ۶ ماهه: ${trendLabel} · مجموع ${totalLabel}`}
      className="inline-flex items-center gap-1.5"
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="overflow-visible shrink-0"
        aria-label={`نمودار روند ۶ ماهه (${trendLabel})`}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {total > 0 && <polygon points={areaPoints} fill={`url(#${gradId})`} />}
        <polyline
          fill="none"
          stroke={strokeColor}
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          points={linePoints}
        />
        {total > 0 && (
          <circle
            cx={lastPoint.x}
            cy={lastPoint.y}
            r={2}
            fill={strokeColor}
          />
        )}
      </svg>
    </div>
  );
};
