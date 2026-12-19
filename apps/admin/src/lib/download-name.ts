export function downloadName(name: string, attachment = false) {
  if (attachment || !/\.(?:csv|zip)$/i.test(name) || name.startsWith("电力云平台-")) return name;
  return `电力云平台-${name}`;
}
