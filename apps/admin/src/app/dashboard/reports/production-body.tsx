import type { productionRows } from "./production-statistics";

type Table = ReturnType<typeof productionRows>;
type Line = Table["lines"][number];

export function ProductionBody({ table, annual, total }: { table: Table; annual: boolean; total?: Line }) {
  // 每个小计结束一个可见组。月报按业主，年报按站，筛选后不能直接用目录站数。
  const spans = new Map<number, number>();
  let start = 0;
  for (const [index, line] of table.lines.entries()) {
    if (!line.summary || line === total) continue;
    spans.set(start, index - start + 1);
    start = index + 1;
  }
  const singleStation = annual && spans.size === 1 && !!total;
  const mergedColumns = annual ? 4 : 1;
  return (
    <tbody className={total ? "[&_td]:text-center [&_td]:align-middle" : "[&_td]:text-right"}>
      {table.lines.map((line, index) => {
        const grand = line === total;
        const span = spans.get(index);
        const cells = line.cells.slice();
        if (grand) {
          cells[2] = cells[0];
          cells[0] = "";
          cells[1] = "";
          if (annual) cells[4] = "";
        } else if (annual && !line.summary && typeof cells[4] === "string") {
          cells[4] = cells[4].slice(-2);
        } else if (line.summary && !annual) {
          cells[1] = "";
        }

        return (
          <tr key={line.key} className={line.summary ? "font-semibold" : undefined}>
            {table.headers.map((header, column) => {
              let rowSpan: number | undefined;
              if (grand && column === 0 && singleStation) return null;
              if (!grand && total && column < mergedColumns) {
                if (!span) return null;
                rowSpan = singleStation && column === 0 ? span + 1 : span;
              }
              const lag = line.lag && header === "当年完成率（%）";
              let tone = lag ? "text-destructive font-semibold" : undefined;
              if (grand && column >= 2) tone = "bg-foreground/20";
              else if (line.summary && column >= (annual ? 4 : 2)) tone = "bg-foreground/10";
              return (
                <td key={header} rowSpan={rowSpan} className={tone}>
                  {cells[column] ?? "—"}
                  {lag && <span className="ml-1 text-xs">落后</span>}
                </td>
              );
            })}
          </tr>
        );
      })}
    </tbody>
  );
}
