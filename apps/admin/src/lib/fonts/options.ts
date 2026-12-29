export const fontLabels = {
  geist: "Geist",
  geistMono: "Geist Mono",
  geistSerif: "Geist Serif",
} as const;

export type FontKey = keyof typeof fontLabels;
export const fontKeys = Object.keys(fontLabels) as FontKey[];

// 优先使用平台中文界面字体。缺少中文黑体时使用随后台打包的 Noto 字体。
const platformChinese =
  '"PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", "Noto Sans SC"';
const systemChinese = `${platformChinese}, "Noto Sans SC Variable", system-ui, sans-serif`;

export const chineseFontOptions = [
  { key: "system", label: "系统黑体", family: systemChinese },
  {
    key: "notoSansSC",
    label: "Noto 简体黑体",
    family: `"Noto Sans SC Variable", ${platformChinese}, system-ui, sans-serif`,
  },
  {
    key: "notoSerifSC",
    label: "Noto 简体宋体",
    family: `"Noto Serif SC Variable", "Songti SC", "SimSun", ${systemChinese}`,
  },
  { key: "wenkai", label: "霞鹜文楷", family: `"LXGW WenKai Screen", "Kaiti SC", "KaiTi", ${systemChinese}` },
] as const;

export const chineseFontKeys = chineseFontOptions.map(({ key }) => key);
