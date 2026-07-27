import type { MetricKey, QuarterPoint, Segment } from "./mock-data";
import { type DisplayCurrency, formatDashboardMoneyValue } from "./financial-format";

type LineChartProps = {
  points: QuarterPoint[];
  metric: MetricKey;
  accent?: string;
  currency?: DisplayCurrency;
  onHoverPoint?: (point: { period: string; value: number; x: number; y: number } | null) => void;
};

type SegmentStackProps = {
  segments: Segment[];
};

const chartWidth = 720;
const chartHeight = 260;
const chartPadding = 34;

function getValue(point: QuarterPoint, metric: MetricKey) {
  return point[metric];
}

function formatValue(value: number | null, metric: MetricKey, currency: DisplayCurrency = "RMB") {
  if (value === null) return "暂无数据";
  if (metric.includes("Margin") || metric === "expenseRatio") {
    return `${value.toFixed(1)}%`;
  }

  return formatDashboardMoneyValue(value, currency);
}

export function TrendChart({
  points,
  metric,
  accent = "#1d4ed8",
  currency = "RMB",
  onHoverPoint,
}: LineChartProps) {
  const drawablePoints = points.flatMap((point) => {
    const value = getValue(point, metric);
    return value === null || !Number.isFinite(value) ? [] : [{ ...point, value }];
  });

  if (!drawablePoints.length) {
    return (
      <div className="chart-shell chart-empty-shell">
        <span>暂无可绘制数据</span>
      </div>
    );
  }

  const values = drawablePoints.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const innerWidth = chartWidth - chartPadding * 2;
  const innerHeight = chartHeight - chartPadding * 2;

  const coords = drawablePoints.map((point, index) => {
    const x = chartPadding + (index / Math.max(drawablePoints.length - 1, 1)) * innerWidth;
    const value = point.value;
    const y = chartPadding + (1 - (value - min) / span) * innerHeight;
    return { x, y, value, period: point.period };
  });

  const path = coords
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
    .join(" ");

  const areaPath = `${path} L ${coords.at(-1)?.x ?? chartPadding} ${chartHeight - chartPadding} L ${chartPadding} ${chartHeight - chartPadding} Z`;

  return (
    <div className="chart-shell">
      <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} role="img" aria-label="财务趋势图">
        <defs>
          <linearGradient id={`area-${metric}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={accent} stopOpacity="0.24" />
            <stop offset="100%" stopColor={accent} stopOpacity="0.03" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3].map((line) => {
          const y = chartPadding + (line / 3) * innerHeight;
          return (
            <line
              key={line}
              x1={chartPadding}
              x2={chartWidth - chartPadding}
              y1={y}
              y2={y}
              className="chart-grid"
            />
          );
        })}
        <path d={areaPath} fill={`url(#area-${metric})`} />
        <path d={path} className="trend-line" style={{ stroke: accent }} />
        {coords.map((point) => (
          <g
            key={point.period}
            className="trend-hotspot"
            onMouseEnter={() => onHoverPoint?.(point)}
            onMouseLeave={() => onHoverPoint?.(null)}
            onFocus={() => onHoverPoint?.(point)}
            onBlur={() => onHoverPoint?.(null)}
            tabIndex={0}
          >
            <line
              x1={point.x}
              x2={point.x}
              y1={chartPadding}
              y2={chartHeight - chartPadding}
              className="trend-hover-line"
            />
            <circle cx={point.x} cy={point.y} r="4.5" className="trend-dot" style={{ fill: accent }} />
            <circle cx={point.x} cy={point.y} r="15" className="trend-target" />
            <text x={point.x} y={chartHeight - 11} textAnchor="middle" className="chart-label">
              {point.period}
            </text>
          </g>
        ))}
        <text x={chartPadding} y={18} className="chart-value">
          {formatValue(max, metric, currency)}
        </text>
        <text x={chartPadding} y={chartHeight - chartPadding + 3} className="chart-value">
          {formatValue(min, metric, currency)}
        </text>
      </svg>
    </div>
  );
}

export function SegmentStackChart({ segments }: SegmentStackProps) {
  const periods = [...new Set(segments.flatMap((segment) =>
    segment.trend.map((_, index) => segment.trendPeriods?.[index] ?? `P${index + 1}`),
  ))].sort();
  const periodValue = (segment: Segment, period: string) => {
    const index = segment.trendPeriods?.indexOf(period) ?? Number(period.slice(1)) - 1;
    return index >= 0 ? segment.trend[index] ?? 0 : 0;
  };
  const totals = periods.map((period) =>
    segments.reduce((sum, segment) => sum + periodValue(segment, period), 0),
  );
  const max = Math.max(...totals, 1);
  const availableWidth = 520;
  const gap = periods.length > 1 ? Math.min(42, availableWidth / periods.length / 2) : 0;
  const barWidth = Math.min(64, (availableWidth - gap * Math.max(periods.length - 1, 0)) / Math.max(periods.length, 1));
  const baseY = 220;
  const scale = 150 / max;

  return (
    <div className="chart-shell compact">
      <svg viewBox="0 0 620 250" role="img" aria-label="业务分部堆叠柱状图">
        {[0, 1, 2].map((line) => (
          <line
            key={line}
            x1="24"
            x2="596"
            y1={baseY - line * 60}
            y2={baseY - line * 60}
            className="chart-grid"
          />
        ))}
        {periods.map((period, periodIndex) => {
          let offset = 0;
          const seriesWidth = periods.length * barWidth + Math.max(periods.length - 1, 0) * gap;
          const x = 50 + (availableWidth - seriesWidth) / 2 + periodIndex * (barWidth + gap);

          return (
            <g key={periodIndex}>
              {segments.map((segment) => {
                const height = periodValue(segment, period) * scale;
                const y = baseY - offset - height;
                offset += height;
                return (
                  <rect
                    key={`${segment.name}-${periodIndex}`}
                    x={x}
                    y={y}
                    width={barWidth}
                    height={Math.max(height, 2)}
                    rx="4"
                    fill={segment.color}
                    opacity="0.9"
                  />
                );
              })}
              <text x={x + barWidth / 2} y="241" textAnchor="middle" className="chart-label">{period}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function MiniSparkline({ values, color }: { values: number[]; color: string }) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const coords = values.map((value, index) => {
    const x = 4 + (index / Math.max(values.length - 1, 1)) * 112;
    const y = 28 - ((value - min) / span) * 24;
    return { x, y };
  });
  const path = coords
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
    .join(" ");

  return (
    <svg viewBox="0 0 120 36" className="sparkline" aria-hidden="true">
      <path d={path} fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}
