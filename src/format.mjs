const useColor = (noColorFlag) => !noColorFlag && !process.env.NO_COLOR && process.stdout.isTTY;

export function createStyler(noColorFlag = false) {
  const enabled = useColor(noColorFlag);
  const wrap = (code) => (s) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  return {
    bold: wrap('1'),
    dim: wrap('2'),
    red: wrap('31'),
    green: wrap('32'),
    yellow: wrap('33'),
    cyan: wrap('36'),
    blue: wrap('34')
  };
}

export function renderBarChart(items, total, styler, maxLabelWidth = 26) {
  if (!items.length) return '  (none)';
  const maxCount = Math.max(...items.map((i) => i.count), 1);
  const width = Math.min(maxLabelWidth, Math.max(...items.map((i) => i.name.length), 8));
  return items
    .map((item) => {
      const label = item.name.length > width ? `${item.name.slice(0, width - 1)}…` : item.name.padEnd(width);
      const pct = total > 0 ? ((item.count / total) * 100).toFixed(1).padStart(5) : '  0.0';
      const barLen = Math.max(1, Math.round((item.count / maxCount) * 20));
      const bar = styler.cyan('█'.repeat(barLen)) + styler.dim('░'.repeat(20 - barLen));
      return `  ${label}  ${bar}  ${String(item.count).padStart(5)} (${pct}%)`;
    })
    .join('\n');
}
