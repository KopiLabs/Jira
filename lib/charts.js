// Server-rendered SVG and CSS bars. Hover values come from <title>; every chart has a table view.
// Colours: teal = finished work, orange = incoming work, grey = reference lines. Each is also named in a legend or label.
export const COLORS = { done: "#00968A", open: "#9CCBC7", created: "#D9822B", muted: "#B8B0A6" };
const W = 600, H = 240, L = 42, R = 16, T = 18, B = 30;
const round = (n) => Math.round(n * 10) / 10;

// a y-axis maximum that gives tidy gridline numbers
function nice(max) {
  if (max <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(max / 4));
  const m = [1, 2, 2.5, 5, 10].find((f) => f * step * 4 >= max) * step;
  return m * 4;
}

const Grid = ({ max }) =>
  [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const y = H - B - f * (H - T - B);
    return (
      <g key={f}>
        <line className="gridline" x1={L} x2={W - R} y1={y} y2={y} />
        <text x={L - 8} y={y + 4} textAnchor="end">{round(max * f)}</text>
      </g>
    );
  });

export const Legend = ({ items }) => (
  <p className="legend" aria-label="Legend">
    {items.map(([label, color, dashed]) => (
      <span key={label} className="lg"><i className={dashed ? "swatch dashed" : "swatch"} style={{ "--c": color }} />{label}</span>
    ))}
  </p>
);

const Table = ({ head, rows }) => (
  <details className="table-toggle">
    <summary>Show as table</summary>
    <table>
      <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody>
    </table>
  </details>
);

export function Burndown({ data }) {
  const { unit } = data[0];
  const max = nice(Math.max(data[0].ideal, ...data.map((d) => d.left ?? 0), 1));
  const x = (d) => L + (d.day / (data.length - 1)) * (W - L - R);
  const y = (v) => H - B - (v / max) * (H - T - B);
  const actual = data.filter((d) => d.left !== null);
  const last = actual[actual.length - 1];
  const every = Math.ceil((data.length - 1) / 7);
  const slot = (W - L - R) / (data.length - 1);
  return (
    <>
      <Legend items={[[`${unit} left`, COLORS.done], ["Even pace to finish on time", COLORS.muted, true]]} />
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Burndown of ${unit} left per day`}>
        <Grid max={max} />
        <polygon className="area" points={`${x(actual[0])},${y(0)} ${actual.map((d) => `${x(d)},${y(d.left)}`).join(" ")} ${x(last)},${y(0)}`} />
        <polyline className="ideal" points={data.map((d) => `${x(d)},${y(d.ideal)}`).join(" ")} />
        <polyline className="actual" points={actual.map((d) => `${x(d)},${y(d.left)}`).join(" ")} />
        {last.day < data.length - 1 && (
          <g>
            <line className="today" x1={x(last)} x2={x(last)} y1={T} y2={H - B} />
            <text x={x(last)} y={T - 5} textAnchor="middle">Today</text>
          </g>
        )}
        {data.map((d) => {
          const real = d.left !== null;
          return (
            <g key={d.day}>
              {real && <circle className="dot" cx={x(d)} cy={y(d.left)} r={d === last ? 5 : 3.5} />}
              <rect className="hit" x={x(d) - slot / 2} y={T} width={slot} height={H - T - B}>
                <title>{`Day ${d.day}: ${real ? `${d.left} ${unit} left, ` : ""}even pace ${round(d.ideal)}`}</title>
              </rect>
              {d.day % every === 0 && <text x={x(d)} y={H - 10} textAnchor="middle">{d.day === 0 ? "Start" : `Day ${d.day}`}</text>}
            </g>
          );
        })}
        <text className="endlabel" x={x(last) + (last.day === data.length - 1 ? -8 : 8)} y={y(last.left) - 10}
          textAnchor={last.day === data.length - 1 ? "end" : "start"}>{last.left} left</text>
      </svg>
      <Table head={["Day", `${unit} left`, "Even pace"]} rows={data.map((d) => [d.day, d.left ?? "", round(d.ideal)])} />
    </>
  );
}

export function Velocity({ data }) {
  const unit = data.some((d) => d.points) ? "points" : "issues";
  const avg = data.reduce((n, d) => n + d[unit], 0) / data.length;
  const max = nice(Math.max(...data.map((d) => d[unit]), avg, 1));
  const slot = (W - L - R) / data.length;
  const width = Math.min(slot - 12, 48);
  const y = (v) => H - B - (v / max) * (H - T - B);
  return (
    <>
      <Legend items={[[`${unit} finished`, COLORS.done], [`Average (${round(avg)})`, COLORS.muted, true]]} />
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Finished ${unit} per sprint`}>
        <Grid max={max} />
        {data.map((d, i) => {
          const h = Math.max((d[unit] / max) * (H - T - B), d[unit] ? 2 : 0);
          const left = L + i * slot + (slot - width) / 2;
          const r = Math.min(4, h);
          return (
            <g key={d.name}>
              <path className="column" d={`M${left},${H - B} v${r - h} q0,${-r} ${r},${-r} h${width - 2 * r} q${r},0 ${r},${r} v${h - r} z`} />
              <text className="value" x={left + width / 2} y={H - B - h - 6} textAnchor="middle">{d[unit]}</text>
              <rect className="hit" x={L + i * slot} y={T} width={slot} height={H - T - B}>
                <title>{`${d.name}: ${d[unit]} ${unit} finished (${d.issues} issues)`}</title>
              </rect>
              <text x={left + width / 2} y={H - 10} textAnchor="middle">{d.name}</text>
            </g>
          );
        })}
        <line className="avg" x1={L} x2={W - R} y1={y(avg)} y2={y(avg)} />
      </svg>
      <Table head={["Sprint", "Points", "Issues"]} rows={data.map((d) => [d.name, d.points, d.issues])} />
    </>
  );
}

// Work coming in vs work finished, per week.
export function Flow({ data }) {
  const max = nice(Math.max(...data.flatMap((d) => [d.created, d.done]), 1));
  const slot = (W - L - R) / data.length;
  const width = Math.min((slot - 14) / 2, 26);
  const y = (v) => H - B - (v / max) * (H - T - B);
  const bar = (left, v, cls) => {
    const h = Math.max(H - B - y(v), v ? 2 : 0);
    const r = Math.min(3, h);
    return <path className={cls} d={`M${left},${H - B} v${r - h} q0,${-r} ${r},${-r} h${width - 2 * r} q${r},0 ${r},${r} v${h - r} z`} />;
  };
  return (
    <>
      <Legend items={[["Created", COLORS.created], ["Finished", COLORS.done]]} />
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Issues created and finished per week">
        <Grid max={max} />
        {data.map((d, i) => {
          const mid = L + i * slot + slot / 2;
          return (
            <g key={d.label}>
              {bar(mid - width - 1, d.created, "col-created")}
              {bar(mid + 1, d.done, "col-done")}
              <rect className="hit" x={L + i * slot} y={T} width={slot} height={H - T - B}>
                <title>{`Week of ${d.label}: ${d.created} created, ${d.done} finished`}</title>
              </rect>
              <text x={mid} y={H - 10} textAnchor="middle">{d.label}</text>
            </g>
          );
        })}
      </svg>
      <Table head={["Week of", "Created", "Finished"]} rows={data.map((d) => [d.label, d.created, d.done])} />
    </>
  );
}

// One bar split by status: where all the work sits right now.
export function Split({ parts }) {
  const total = parts.reduce((n, p) => n + p.n, 0);
  return (
    <>
      <div className="stack-bar" role="img" aria-label={parts.map((p) => `${p.name} ${p.n}`).join(", ")}>
        {parts.filter((p) => p.n).map((p) => (
          <span key={p.name} style={{ flex: p.n, background: p.color }} title={`${p.name}: ${p.n} of ${total}`} />
        ))}
      </div>
      <ul className="stack-key">
        {parts.map((p) => (
          <li key={p.name}><i className="swatch" style={{ "--c": p.color }} />{p.name}<b>{p.n}</b>
            <small>{total ? Math.round((p.n / total) * 100) : 0}%</small></li>
        ))}
      </ul>
    </>
  );
}

// Horizontal bars. `rows`: [{ name, n, color }] or, with `second`, stacked [{ name, a, b }].
export function HBars({ rows, stacked, aLabel, bLabel }) {
  const max = Math.max(...rows.map((r) => (stacked ? r.a + r.b : r.n)), 1);
  return (
    <>
      {stacked && <Legend items={[[aLabel, COLORS.done], [bLabel, COLORS.open]]} />}
      <ul className="hbars">
        {rows.map((r) => (
          <li key={r.name} title={stacked ? `${r.name}: ${r.a} ${aLabel.toLowerCase()}, ${r.b} ${bLabel.toLowerCase()}` : `${r.name}: ${r.n}`}>
            <span className="name">{r.name}</span>
            <span className="track">
              {stacked ? (
                <>
                  <i style={{ width: `${(r.a / max) * 100}%`, background: COLORS.done }} />
                  <i style={{ width: `${(r.b / max) * 100}%`, background: COLORS.open }} />
                </>
              ) : <i style={{ width: `${(r.n / max) * 100}%`, background: r.color ?? COLORS.done }} />}
            </span>
            <b>{stacked ? r.a + r.b : r.n}</b>
          </li>
        ))}
      </ul>
    </>
  );
}

// Money spent per month. `data`: [{ key, label, total }] with totals in cents.
export function Spend({ data, format }) {
  const max = nice(Math.max(...data.map((d) => d.total / 100), 1));
  const slot = (W - L - R) / data.length;
  const width = Math.min(slot - 10, 30);
  return (
    <>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Money spent per month">
        <Grid max={max} />
        {data.map((d, i) => {
          const h = Math.max((d.total / 100 / max) * (H - T - B), d.total ? 2 : 0);
          const left = L + i * slot + (slot - width) / 2;
          const r = Math.min(4, h);
          return (
            <g key={d.key}>
              <path className="column" d={`M${left},${H - B} v${r - h} q0,${-r} ${r},${-r} h${width - 2 * r} q${r},0 ${r},${r} v${h - r} z`} />
              {i === data.length - 1 && d.total > 0 && <text className="value" x={left + width / 2} y={H - B - h - 6} textAnchor="middle">{format(d.total)}</text>}
              <rect className="hit" x={L + i * slot} y={T} width={slot} height={H - T - B}>
                <title>{`${d.label}: ${format(d.total)}`}</title>
              </rect>
              <text x={left + width / 2} y={H - 10} textAnchor="middle">{d.label}</text>
            </g>
          );
        })}
      </svg>
      <Table head={["Month", "Spent"]} rows={data.map((d) => [d.key, format(d.total)])} />
    </>
  );
}
