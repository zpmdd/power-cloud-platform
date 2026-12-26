import { trimFormText } from "@/lib/service-text";

export const planTextFields = [
  ["name", "方案名称"],
  ["title", "任务内容"],
  ["category", "任务类别"],
  ["cycle", "执行周期"],
] as const;

type Field = (typeof planTextFields)[number][0];

export function validatePlanText(input: Record<Field, string>) {
  const cleaned = { ...input };
  const errors: Partial<Record<Field, string>> = {};
  for (const [key, label] of planTextFields) {
    cleaned[key] = trimFormText(input[key]);
    // 与服务端一致，按码点分别检查原文和实际保存的内容。
    if (key !== "title" && Array.from(cleaned[key]).length > 224) {
      errors[key] = `${label}去除首尾空白后最多 224 字，请缩短后再提交。`;
    } else if (Array.from(input[key]).length > 1000) {
      errors[key] = `${label}含首尾空白最多 1000 字，请缩短后再提交。`;
    }
  }
  return { cleaned, errors };
}
