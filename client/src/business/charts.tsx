import { compactMoney, money } from "./format";

const PALETTE = ["#c65a3a", "#5b7fbf", "#4c9a76", "#d9a13b", "#8b7bc7", "#c9718a", "#6d8f96", "#9b8f7d"];

/** Two-series area chart drawn as plain SVG so it inherits the workspace palette in both themes. */
export function TrendChart({ points, height = 226 }: { points: { label: string; revenue: number; expenses: number }[]; height?: number }) {
  const width = 760;
  const pad = { top: 16, right: 14, bottom: 28, left: 52 };
  const innerWidth = width - pad.left - pad.right;
  const innerHeight = height - pad.top - pad.bottom;
  const max = Math.max(1, ...points.flatMap(point => [point.revenue, point.expenses]));
  const step = points.length > 1 ? innerWidth / (points.length - 1) : innerWidth;
  const y = (value: number) => pad.top + innerHeight - (value / max) * innerHeight;
  const x = (index: number) => pad.left + index * step;

  const line = (key: "revenue" | "expenses") =>
    points.map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)},${y(point[key]).toFixed(1)}`).join(" ");
  const area = (key: "revenue" | "expenses") =>
    `${line(key)} L${x(points.length - 1).toFixed(1)},${(pad.top + innerHeight).toFixed(1)} L${x(0).toFixed(1)},${(pad.top + innerHeight).toFixed(1)} Z`;

  if (points.length === 0) return null;

  return (
    <div className="bx-chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Revenue and expenses trend">
        <defs>
          <linearGradient id="bx-revenue" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#c65a3a" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#c65a3a" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="bx-expenses" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#5b7fbf" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#5b7fbf" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map(fraction => {
          const value = max * fraction;
          const lineY = y(value);
          return (
            <g key={fraction}>
              <line x1={pad.left} x2={width - pad.right} y1={lineY} y2={lineY} className="bx-grid-line" />
              <text x={pad.left - 10} y={lineY + 3} textAnchor="end" className="bx-axis-label">
                {compactMoney(value)}
              </text>
            </g>
          );
        })}
        <path d={area("revenue")} fill="url(#bx-revenue)" />
        <path d={area("expenses")} fill="url(#bx-expenses)" />
        <path d={line("expenses")} fill="none" stroke="#5b7fbf" strokeWidth="1.8" strokeLinejoin="round" />
        <path d={line("revenue")} fill="none" stroke="#c65a3a" strokeWidth="2" strokeLinejoin="round" />
        {points.map((point, index) => (
          <g key={point.label}>
            <circle cx={x(index)} cy={y(point.revenue)} r={index === points.length - 1 ? 3.2 : 2.1} fill="#c65a3a" />
            {(points.length <= 8 || index % 2 === 0) && (
              <text x={x(index)} y={height - 8} textAnchor="middle" className="bx-axis-label">
                {point.label}
              </text>
            )}
          </g>
        ))}
      </svg>
      <div className="bx-chart-legend">
        <span><i style={{ background: "#c65a3a" }} />Revenue</span>
        <span><i style={{ background: "#5b7fbf" }} />Expenses</span>
      </div>
    </div>
  );
}

export function BarList({ data, empty = "No data yet", limit = 6 }: { data: { name: string; value: number }[]; empty?: string; limit?: number }) {
  if (data.length === 0) return <p className="bx-muted">{empty}</p>;
  const top = Math.max(...data.map(row => row.value), 1);
  return (
    <ul className="bx-barlist">
      {data.slice(0, limit).map((row, index) => (
        <li key={row.name}>
          <div className="bx-barlist-top">
            <span>{row.name}</span>
            <b>{money(row.value)}</b>
          </div>
          <div className="bx-barlist-track">
            <i style={{ width: `${Math.max(2, (row.value / top) * 100)}%`, background: PALETTE[index % PALETTE.length] }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Donut({ data, empty = "No expenses recorded" }: { data: { name: string; value: number }[]; empty?: string }) {
  const rows = data.filter(row => row.value > 0).slice(0, 8);
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  if (rows.length === 0 || total === 0) return <p className="bx-muted">{empty}</p>;
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return (
    <div className="bx-donut-wrap">
      <svg viewBox="0 0 140 140" className="bx-donut" role="img" aria-label="Expense breakdown">
        <circle cx="70" cy="70" r={radius} fill="none" stroke="currentColor" strokeWidth="16" className="bx-donut-track" />
        {rows.map((row, index) => {
          const length = (row.value / total) * circumference;
          const circle = (
            <circle
              key={row.name}
              cx="70"
              cy="70"
              r={radius}
              fill="none"
              stroke={PALETTE[index % PALETTE.length]}
              strokeWidth="16"
              strokeDasharray={`${length} ${circumference - length}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 70 70)"
              strokeLinecap="butt"
            />
          );
          offset += length;
          return circle;
        })}
        <text x="70" y="66" textAnchor="middle" className="bx-donut-label">{compactMoney(total)}</text>
        <text x="70" y="82" textAnchor="middle" className="bx-donut-sub">total spend</text>
      </svg>
      <ul className="bx-legend">
        {rows.map((row, index) => (
          <li key={row.name}>
            <i style={{ background: PALETTE[index % PALETTE.length] }} />
            <span>{row.name}</span>
            <b>{Math.round((row.value / total) * 100)}%</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Columns({ data, label }: { data: { label: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...data.map(row => row.value));
  return (
    <div className="bx-columns" role="img" aria-label={label}>
      {data.map(row => (
        <div key={row.label} className="bx-column">
          <span className="bx-column-value">{row.value || ""}</span>
          <div className="bx-column-track">
            <i style={{ height: `${Math.max(row.value === 0 ? 0 : 6, (row.value / max) * 100)}%` }} />
          </div>
          <small>{row.label}</small>
        </div>
      ))}
    </div>
  );
}
