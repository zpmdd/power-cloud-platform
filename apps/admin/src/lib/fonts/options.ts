export const fontLabels = {
  geist: "Geist",
  geistMono: "Geist Mono",
  geistSerif: "Geist Serif",
} as const;

export type FontKey = keyof typeof fontLabels;
export const fontKeys = Object.keys(fontLabels) as FontKey[];

const systemChinese =
  '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", system-ui, sans-serif';

export const chineseFontOptions = [
  { key: "system", label: "系统黑体", family: systemChinese },
  { key: "notoSansSC", label: "Noto 简体黑体", family: `"Noto Sans SC Variable", ${systemChinese}` },
  {
    key: "notoSerifSC",
    label: "Noto 简体宋体",
    family: `"Noto Serif SC Variable", "Songti SC", "SimSun", ${systemChinese}`,
  },
  { key: "wenkai", label: "霞鹜文楷", family: `"LXGW WenKai Screen", "Kaiti SC", "KaiTi", ${systemChinese}` },
] as const;

export const chineseFontKeys = chineseFontOptions.map(({ key }) => key);
