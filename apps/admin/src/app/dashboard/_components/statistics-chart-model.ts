export type StatisticsRow = { label: string; values: readonly (number | null)[] };

export function chartModel(data: readonly StatisticsRow[], series: readonly string[]) {
  let low = 0;
  let high = 0;
  let filled = 0;
  let integer = true;
  const rows = [];
  for (const { label, values } of data) {
    const readings = [];
    for (const column of series.keys()) {
      const value = values[column];
      if (value == null || !Number.isFinite(value)) {
        readings.push(null);
        continue;
      }
      readings.push(value);
      filled += 1;
      low = Math.min(low, value);
      high = Math.max(high, value);
      if (!Number.isInteger(value)) integer = false;
    }
    rows.push({ label, index: rows.length, values: readings });
  }
  if (filled === 0) return null;

  // 两侧共用一个步长，零线始终落在刻度上。计数不产生小数刻度。
  const raw = Math.max(integer ? 1 : 0, (high - low) / 4);
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = Math.ceil(raw / base) * base;
  const start = Math.floor(low / step);
  const end = high === low ? 1 : Math.ceil(high / step);
  const ticks = Array.from({ length: end - start + 1 }, (_, i) => (start + i) * step);
  const percent = (value: number) => ((value / step - start) / (end - start)) * 100;
  return { rows, ticks, percent, missing: filled < rows.length * series.length };
}

// 只压缩同一月份的日期轴，读数和可访问名称始终保留原始日期。
export function categoryAxis(rows: readonly StatisticsRow[], columns: number) {
  const month = rows[0]?.label.slice(0, 7);
  const daily =
    rows.length > 1 && rows.every(({ label }) => /^\d{4}-\d{2}-\d{2}$/.test(label) && label.startsWith(month));
  const labels = rows.map(({ label }) => (daily ? label.slice(-2) : label));
  const width = labels.reduce(
    (max, label) => {
      const em = [...label].reduce((sum, char) => sum + (char.charCodeAt(0) < 128 ? 0.63 : 1), 0.4);
      return Math.max(max, Math.min(em, 8));
    },
    Math.max(1.8, columns * 0.9),
  );
  return { labels, minWidth: `${rows.length * width}em` };
}

// 每段单独向零线闭合，缺报处不连线，不跨空档填色。
export function linePaths(rows: readonly StatisticsRow[], column: number, percent: (value: number) => number) {
  const baseline = 100 - percent(0);
  let line = "";
  let area = "";
  let first = 0;
  let segment = "";
  for (const [index, row] of rows.entries()) {
    const value = row.values[column];
    if (value == null) continue;
    const x = ((index + 0.5) / rows.length) * 100;
    if (!segment) first = x;
    segment += `${segment ? "L" : "M"}${x} ${100 - percent(value)}`;
    if (rows[index + 1]?.values[column] == null) {
      line += segment;
      area += `${segment}V${baseline}H${first}Z`;
      segment = "";
    }
  }
  return { line, area };
}

const axis = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumSignificantDigits: 4 });
export function tickLabel(value: number) {
  if (value !== 0 && (Math.abs(value) < 0.001 || Math.abs(value) >= 1e12)) return value.toExponential(1);
  return axis.format(value);
}

export function chartReading(decimals?: number) {
  const digits = Number.isInteger(decimals) ? Math.max(0, Math.min(decimals ?? 0, 20)) : undefined;
  const formatter = new Intl.NumberFormat("zh-CN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits ?? 20,
  });
  return (value: number | null) => {
    if (value === null) return "无数据";
    if (value !== 0 && Number(value.toFixed(digits ?? 20)) === 0) return String(value);
    return formatter.format(value || 0);
  };
}
