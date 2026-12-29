export const fontLabels = {
  geist: "Geist",
  geistMono: "Geist Mono",
  geistSerif: "Geist Serif",
} as const;

export type FontKey = keyof typeof fontLabels;
export const fontKeys = Object.keys(fontLabels) as FontKey[];

// 默认黑体优先使用随包可变字体，系统黑体保留本机字体优先的顺序。
const platformChinese =
  '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Source Han Sans SC", "Noto Sans SC"';
const systemChinese = `${platformChinese}, "Noto Sans SC Variable", system-ui, sans-serif`;

export const chineseFontOptions = [
  {
    key: "notoSansSC",
    label: "Noto 简体黑体",
    family: `"Noto Sans SC Variable", ${platformChinese}, system-ui, sans-serif`,
  },
  { key: "system", label: "系统黑体", family: systemChinese },
  {
    key: "notoSerifSC",
    label: "Noto 简体宋体",
    family: `"Noto Serif SC Variable", "Songti SC", "SimSun", ${systemChinese}`,
  },
  { key: "wenkai", label: "霞鹜文楷", family: `"LXGW WenKai Screen", "Kaiti SC", "KaiTi", ${systemChinese}` },
] as const;

export const chineseFontKeys = chineseFontOptions.map(({ key }) => key);
