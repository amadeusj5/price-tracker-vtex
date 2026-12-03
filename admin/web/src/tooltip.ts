// One floating card per page that describes the bar under the pointer of any chart.
export interface TipRow {
  label: string;
  value: string;
  /** Class of the bar segment this row describes, so its colour shows next to it. */
  swatch?: string;
  /** An icon shown in place of the swatch. */
  icon?: Node;
}

export interface Tip {
  title: string;
  rows: TipRow[];
  total?: TipRow;
}

let card: HTMLElement | null = null;

function tipCard(): HTMLElement {
  if (card === null) {
    card = document.createElement('div');
    card.className = 'chart-tip';
    card.setAttribute('aria-hidden', 'true');
    card.hidden = true;
    document.body.append(card);
  }
  return card;
}

function rowElement(row: TipRow, className: string): HTMLElement {
  const line = document.createElement('div');
  line.className = className;
  const label = document.createElement('span');
  label.className = 'tip-label';
  if (row.icon) label.append(row.icon);
  else if (row.swatch) {
    const swatch = document.createElement('span');
    swatch.className = `tip-swatch ${row.swatch}`;
    label.append(swatch);
  }
  label.append(row.label);
  const value = document.createElement('span');
  value.className = 'tip-value';
  value.textContent = row.value;
  line.append(label, value);
  return line;
}

function fill(target: HTMLElement, tip: Tip): void {
  const title = document.createElement('div');
  title.className = 'tip-title';
  title.textContent = tip.title;
  target.replaceChildren(title, ...tip.rows.map((row) => rowElement(row, 'tip-row')));
  if (tip.total) target.append(rowElement(tip.total, 'tip-row tip-total'));
}

/** Shows `tips[i]` while the pointer is over the i-th bar of `chart`. */
export function attachTooltip(chart: HTMLElement, tips: Tip[]): void {
  const bars = Array.from(chart.children) as HTMLElement[];
  let active: HTMLElement | null = null;

  const hide = () => {
    active?.classList.remove('active');
    active = null;
    chart.classList.remove('hovering');
    tipCard().hidden = true;
  };

  chart.onpointermove = (event) => {
    const bar = (event.target as HTMLElement).closest('.bar') as HTMLElement | null;
    const index = bar ? bars.indexOf(bar) : -1;
    if (bar === null || index < 0 || !tips[index]) return hide();

    const target = tipCard();
    if (bar !== active) {
      active?.classList.remove('active');
      active = bar;
      bar.classList.add('active');
      chart.classList.add('hovering');
      fill(target, tips[index]);
      target.hidden = false;
    }

    // Just above the bar's top, centred on it, kept inside the chart's width and the window.
    const chartBox = chart.getBoundingClientRect();
    const barBox = bar.getBoundingClientRect();
    const segmentTops = (Array.from(bar.children) as HTMLElement[]).filter((segment) => segment.offsetHeight > 0).map((segment) => segment.getBoundingClientRect().top);
    const barTop = segmentTops.length > 0 ? Math.min(...segmentTops) : barBox.bottom;
    const margin = 8;
    const left = Math.min(
      Math.min(chartBox.right, window.innerWidth - margin) - target.offsetWidth,
      Math.max(Math.max(chartBox.left, margin), barBox.left + barBox.width / 2 - target.offsetWidth / 2),
    );
    const above = barTop - target.offsetHeight - margin;
    const top = above >= margin ? above : barTop + margin;
    target.style.left = `${Math.round(left)}px`;
    target.style.top = `${Math.round(top)}px`;
  };
  chart.onpointerleave = hide;
}
