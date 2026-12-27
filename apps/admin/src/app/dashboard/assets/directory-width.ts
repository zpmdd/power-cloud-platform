// 64rem 起分栏，扣除 1rem 间距后给右侧内容至少留 40rem。
export const directoryWidth = { min: 13, initial: 15, max: 23 };

export function dragWidth(start: number, movement: number, rem: number) {
  const width = Math.round((start + movement / rem) * 100) / 100;
  return Math.min(directoryWidth.max, Math.max(directoryWidth.min, width));
}

export function keyWidth(width: number, key: string): number | undefined {
  switch (key) {
    case "ArrowLeft":
      return Math.max(directoryWidth.min, width - 1);
    case "ArrowRight":
      return Math.min(directoryWidth.max, width + 1);
    case "Home":
      return directoryWidth.min;
    case "End":
      return directoryWidth.max;
    case "Enter":
    case " ":
      return directoryWidth.initial;
    default:
      return undefined;
  }
}
