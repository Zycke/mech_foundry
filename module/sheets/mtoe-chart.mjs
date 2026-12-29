/** Lays out the MTOE chart's columns for the space there is and draws the lines from the top to them. */
const MIN = 144, MAX = 216, GAP = 14, GUTTER = 14;

/** Scroll the picked unit into view, clear of the details panel over the bottom of the tab. */
export function revealSelected(root) {
  const box = root.querySelector('.mtoe-box.selected'), panel = root.querySelector('.mtoe-panel');
  if (!box) return;
  box.style.scrollMargin = `12px 0 ${(panel?.offsetHeight ?? 0) + 12}px`;
  box.scrollIntoView({ block: 'nearest' });
}

/** Lay the chart in `root` out now and whenever its size changes. Returns the observer (disconnect it before the next render). */
export function watchChart(root) {
  const chart = root.querySelector('.mtoe-chart');
  if (!chart?.querySelector('.mtoe-columns')) return null;
  const observer = new ResizeObserver(() => layoutChart(chart));
  observer.observe(chart);
  layoutChart(chart);
  return observer;
}

function layoutChart(chart) {
  const grid = chart.querySelector('.mtoe-columns'), columns = [...grid.children], width = chart.clientWidth;
  if (!width || !columns.length) return; // the tab isn't open
  const fit = (w) => Math.max(1, Math.floor((w + GAP) / (MIN + GAP)));
  let rows = Math.ceil(columns.length / fit(width));
  if (rows > 1) rows = Math.ceil(columns.length / fit(width - GUTTER)); // room for the line down to the later rows
  grid.style.paddingLeft = rows > 1 ? `${GUTTER}px` : '0';
  grid.style.gridTemplateColumns = `repeat(${Math.ceil(columns.length / rows)}, minmax(0, ${MAX}px))`; // rows of about the same length

  const box = chart.getBoundingClientRect(), scale = box.width / chart.offsetWidth || 1; // (a sheet can be scaled)
  const at = (el) => {
    const r = el.getBoundingClientRect();
    return { x: (r.left - box.left + r.width / 2) / scale, top: (r.top - box.top) / scale, bottom: (r.bottom - box.top) / scale };
  };
  const lines = new Map(); // top of a row → its columns
  for (const c of columns) {
    const p = at(c.firstElementChild), key = Math.round(p.top);
    lines.set(key, [...(lines.get(key) ?? []), p]);
  }
  const head = at(chart.querySelector('.mtoe-head > :last-child'));
  let path = '', first = null;
  for (const [top, row] of [...lines].sort((a, b) => a[0] - b[0])) {
    const bus = top - 9, xs = row.map(p => p.x);
    let left = Math.min(...xs), right = Math.max(...xs);
    if (first === null) {
      first = bus;
      left = Math.min(left, head.x); right = Math.max(right, head.x);
      path += `M${head.x} ${head.bottom}V${bus}`;
      if (lines.size > 1) left = 3;
    } else {
      left = 3;
      path += `M3 ${first}V${bus}`;
    }
    path += `M${left} ${bus}H${right}` + row.map(p => `M${p.x} ${bus}V${p.top}`).join('');
  }
  chart.querySelector('.mtoe-lines path').setAttribute('d', path);
}
