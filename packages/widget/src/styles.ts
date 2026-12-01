import uplotCss from 'uplot/dist/uPlot.min.css?inline';

// Neutral palette only: no good/bad colours anywhere. Text colours meet WCAG AA on white.
const widgetCss = `
:host {
  all: initial;
  display: block;
  width: 100%;
  min-width: 320px;
  max-width: 900px;
  box-sizing: border-box;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: 14px;
  line-height: 1.4;
  color: #1f2328;
  container: ptni / inline-size;
}
*, *::before, *::after { box-sizing: border-box; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
/* The page that mounts the widget can restyle its card through these custom properties (they cross the shadow root). */
.card {
  background: #ffffff;
  border: var(--ptni-card-border, 1px solid #d0d7de);
  border-radius: var(--ptni-card-radius, 8px);
  padding: var(--ptni-card-padding, 14px 16px);
  margin: var(--ptni-card-margin, 12px 0);
  box-shadow: var(--ptni-card-shadow, none);
}
.header label { max-width: 100%; }
.header select { width: 100%; }
.header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
h2 { font-size: 16px; font-weight: 600; margin: 0; }
select, button { font: inherit; color: inherit; }
select {
  border: 1px solid #8c959f; border-radius: 6px; padding: 4px 8px; background: #fff; max-width: 100%;
}
.chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 4px; padding: 0; list-style: none; }
.chip {
  background: #f3f4f6; border: 1px solid #d0d7de; border-radius: 999px; padding: 3px 10px; font-size: 13px;
}
.discount {
  display: grid; gap: 4px; margin: 10px 0 4px; padding: 8px 12px; border: 1px solid #d0d7de; border-radius: 6px;
  font-size: 13px;
}
.discount div { display: grid; grid-template-columns: minmax(0, 190px) minmax(0, 1fr); gap: 8px; align-items: baseline; }
.discount dt { color: #424a53; }
.discount dd { margin: 0; font-variant-numeric: tabular-nums; }
.discount strong { font-weight: 600; margin-right: 4px; }
.discount span { color: #424a53; }
@container ptni (max-width: 480px) {
  .discount div { grid-template-columns: minmax(0, 1fr); gap: 0; }
  .discount div + div { margin-top: 4px; }
}
.live-note { font-size: 13px; color: #424a53; margin: 6px 0 0; }
.ranges { display: flex; gap: 4px; margin: 10px 0 6px; flex-wrap: wrap; }
.ranges button {
  background: #ffffff; border: 1px solid #8c959f; border-radius: 6px; padding: 3px 10px; cursor: pointer;
  font-size: 13px;
}
.ranges button[aria-pressed="true"] { background: #1f2328; border-color: #1f2328; color: #ffffff; }
button:focus-visible, select:focus-visible { outline: 2px solid #0969da; outline-offset: 2px; }
.chart { position: relative; width: 100%; }
.legend { display: flex; gap: 14px; font-size: 12px; color: #424a53; margin-top: 4px; flex-wrap: wrap; }
.chart-area { display: grid; gap: 12px; }
.chart-column { min-width: 0; }
@container ptni (min-width: 640px) {
  .chart-area { grid-template-columns: minmax(0, 1fr) 264px; align-items: start; }
  .panel-toggle { display: none; }
  .panel[data-expanded="false"] .panel-body { display: block; }
}
.panel-toggle {
  width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 8px 12px; border: 1px solid #d0d7de; border-radius: 6px; background: #ffffff; cursor: pointer;
  font: inherit; font-size: 13px; font-weight: 600; color: #1f2328;
}
.panel-toggle::after { content: ""; width: 7px; height: 7px; border: solid #57606a; border-width: 0 2px 2px 0; transform: rotate(45deg); }
.panel-toggle[aria-expanded="true"]::after { transform: rotate(-135deg); }
.panel[data-expanded="false"] .panel-body { display: none; }
.panel[data-expanded="true"] .panel-body { margin-top: 10px; }
.panel h3 {
  margin: 0 0 4px; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #57606a;
}
.panel h3:not(:first-child) { margin-top: 12px; }
.panel ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.layer {
  width: 100%; display: grid; grid-template-columns: 14px minmax(0, 1fr) auto; align-items: center; gap: 4px 8px;
  padding: 5px 8px; border: 1px solid transparent; border-radius: 6px; background: none; cursor: pointer;
  font: inherit; font-size: 13px; color: #57606a; text-align: left;
}
.layer:hover { background: #f6f8fa; }
.layer[aria-pressed="true"] { color: #1f2328; background: #f6f8fa; border-color: #d0d7de; }
.layer-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.layer-value { font-variant-numeric: tabular-nums; white-space: nowrap; }
.layer-value-wide { grid-column: 2 / -1; font-size: 12px; color: #57606a; font-weight: 400; white-space: normal; }
.swatch { width: 14px; height: 0; border-top: 2px solid currentColor; opacity: 0.35; }
.layer[aria-pressed="true"] .swatch { opacity: 1; }
.swatch-price { color: #1f4e8c; }
.swatch-listPrice { color: #57606a; border-top-style: dashed; }
.swatch-median { color: #8250df; border-top-style: dashed; }
.swatch-minimum { color: #1a7f37; border-top-style: dashed; }
.swatch-event { height: 10px; border: 0; background: rgba(31, 78, 140, 0.3); border-radius: 2px; }
.layer-event[aria-pressed="true"] .swatch-event { background: #bc4c00; }
.axis-label {
  position: absolute; z-index: 11; pointer-events: none; white-space: nowrap; font-size: 11px; font-weight: 600;
  color: #ffffff; background: #1f2328; border-radius: 4px; padding: 2px 6px;
}
.axis-label[hidden] { display: none; }
.axis-label-x { transform: translate(-50%, 4px); }
.axis-label-y { transform: translate(calc(-100% - 4px), -50%); }
.cursor-hline {
  position: absolute; z-index: 10; pointer-events: none; height: 0; padding: 0; border-radius: 0; background: none;
  border-top: 1px dashed rgba(31, 35, 40, 0.45);
}
.u-cursor-x, .u-cursor-y { border-color: rgba(31, 35, 40, 0.35) !important; }
.legend span::before {
  content: ""; display: inline-block; width: 18px; height: 0; vertical-align: middle; margin-right: 6px;
  border-top: 2px solid #1f4e8c;
}
.legend .l-list::before { border-top: 2px dashed #57606a; }
.legend .l-gap::before { height: 10px; border: 0; background: rgba(110, 118, 129, 0.35); }
.legend .l-event::before { height: 10px; border: 0; background: rgba(31, 78, 140, 0.15); }
.tooltip {
  position: absolute; top: 0; left: 0; z-index: 10; pointer-events: none; white-space: nowrap;
  background: #ffffff; border: 1px solid #8c959f; border-radius: 6px; padding: 6px 8px; font-size: 12px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
}
.tooltip[hidden] { display: none; }
.tt-date { font-weight: 600; }
.tt-event { color: #424a53; }
.tt-key { display: inline-block; width: 12px; margin-right: 6px; vertical-align: middle; border-top: 2px solid #1f4e8c; }
.tt-list { border-top: 2px dashed #57606a; }
.stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin: 12px 0 0; }
.stats div { background: #f6f8fa; border-radius: 6px; padding: 6px 8px; }
.stats dt { font-size: 12px; color: #424a53; }
.stats dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; }
.footer { font-size: 12px; color: #424a53; margin: 10px 0 0; }
.message { margin: 10px 0 0; }
.retry {
  margin-top: 8px; background: #ffffff; border: 1px solid #8c959f; border-radius: 6px; padding: 4px 12px; cursor: pointer;
}
.skeleton { background: #eaeef2; border-radius: 6px; }
.sk-line { height: 14px; margin: 10px 0; }
.sk-chart { height: var(--chart-height, 260px); margin-top: 12px; }
@media (prefers-reduced-motion: no-preference) {
  .skeleton { animation: pulse 1.4s ease-in-out infinite; }
}
@keyframes pulse { 50% { opacity: 0.55; } }
@container ptni (max-width: 480px) {
  .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
`;

export const WIDGET_CSS = uplotCss + widgetCss;
