import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants.js";

import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: false,
  async redirects() {
    return ["/", "/dashboard"].map((source) => ({
      source,
      destination: "/dashboard/work/home",
      permanent: false,
    }));
  },
};

export default function config(phase) {
  if (phase === PHASE_DEVELOPMENT_SERVER || phase === PHASE_PRODUCTION_BUILD) {
    // 直接启动 Next 和离线构建均从锁定包提供阅读器资源，原件不离开浏览器。
    const pdf = join(import.meta.dirname, "node_modules/pdfjs-dist");
    const dest = join(import.meta.dirname, "public/pdfjs");
    for (const file of [
      "build/pdf.worker.min.mjs",
      "cmaps",
      "standard_fonts",
      "iccs",
      "wasm",
      "web/images",
      "LICENSE",
    ]) {
      cpSync(join(pdf, file), join(dest, file), { recursive: true, filter: (src) => !/quickjs/i.test(basename(src)) });
    }
    // 阅读器自带的 :root 颜色和控件样式仅对原件阅读区生效。
    const css = "web/pdf_viewer.css";
    const viewer = readFileSync(join(pdf, css), "utf8").replaceAll(":root", ":scope");
    writeFileSync(
      join(dest, css),
      `/* Modified to scope PDF.js styles to the viewer. */\n@scope (.training-pdf) {\n${viewer}\n}\n`,
    );
  }
  return nextConfig;
}
