export function downloadName(name: string, attachment = false) {
  if (attachment || !name.toLowerCase().endsWith(".csv") || name.startsWith("电力云平台-")) return name;
  return `电力云平台-${name}`;
}
