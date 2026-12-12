import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { brotliDecompressSync } from "node:zlib";

const root = resolve(import.meta.dirname, "..");
const read = (file) => readFileSync(join(root, file), "utf8");
const json = (file) => JSON.parse(read(file));
const lock = json("package-lock.json").packages;
const output = "public/licenses";
const flags = process.argv.slice(2);
assert(
  flags.every((flag) => ["--write", "--media"].includes(flag)),
  "仅支持 --write 和 --media",
);

// Only the name table is needed. WOFF2 table lengths in the compressed stream
// may differ from the original lengths for transformed glyphs and metrics.
function fontNames(bytes) {
  assert.equal(bytes.toString("ascii", 0, 4), "wOF2");
  let cursor = 48;
  function base128() {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = bytes.readUInt8(cursor++);
      value = value * 128 + (byte & 127);
      if (byte < 128) return value;
    }
    throw new Error("无效的 WOFF2 表长");
  }
  let total = 0;
  let nameOffset;
  for (let n = 0; n < bytes.readUInt16BE(12); n++) {
    const flags = bytes.readUInt8(cursor++);
    const code = flags & 63;
    const version = flags >> 6;
    const tag = code === 63 ? bytes.toString("ascii", cursor, cursor + 4) : null;
    if (tag) cursor += 4;
    const glyphs = code === 10 || code === 11 || tag === "glyf" || tag === "loca";
    const size = base128();
    if (code === 5 || tag === "name") nameOffset = total;
    total += (glyphs ? version === 0 : version !== 0) ? base128() : size;
  }
  assert.notEqual(nameOffset, undefined, "无字体 name 表");
  const data = brotliDecompressSync(bytes.subarray(cursor, cursor + bytes.readUInt32BE(20)));
  assert.equal(data.length, total);
  const names = data.subarray(nameOffset);
  const strings = names.readUInt16BE(4);
  const values = new Map();
  for (let i = 0; i < names.readUInt16BE(2); i++) {
    const p = 6 + i * 12;
    const id = names.readUInt16BE(p + 6);
    if (id !== 0 && id !== 5) continue;
    const start = strings + names.readUInt16BE(p + 10);
    const end = start + names.readUInt16BE(p + 8);
    const decoder = new TextDecoder(names.readUInt16BE(p) === 1 ? "macintosh" : "utf-16be");
    const text = decoder.decode(names.subarray(start, end)).replaceAll("\r\n", "\n");
    if (values.has(id)) assert.equal(values.get(id), text, "需核对多语言署名或版本");
    values.set(id, text);
  }
  assert(values.get(0) && values.get(5), "缺少版权或版本字段");
  return [values.get(0), values.get(5).split(";")[0]];
}

const fonts = [
  ["@fontsource-variable/noto-sans-sc", "wght.css", "LICENSE", "noto-sans-and-serif-sc.txt"],
  ["@fontsource-variable/noto-serif-sc", "wght.css", "LICENSE", "noto-sans-and-serif-sc.txt"],
  ["lxgw-wenkai-screen-webfont", "lxgwwenkaiscreen.css", "OFL.txt", "lxgw-wenkai-screen.txt"],
  ...["sans", "mono", "serif-variable"].map((face) => ["geist", `dist/${face}.js`, "LICENSE.txt", "geist.txt"]),
];
const fontPackages = new Set(fonts.map(([name]) => name));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fontHashes = [];
for (const [name, entry, license, notice] of fonts) {
  const dir = `node_modules/${name}`;
  const file = join(dir, entry);
  const document = read(`${output}/${notice}`);
  assert(document.endsWith(read(join(dir, license))), `${name} 的许可正文已变化`);
  assert(document.includes(`(${lock[dir].version})`), `${name} 的包版本已变化`);
  const files = new Set(read(file).match(/\.\/(?:fonts|files)\/[\w./-]+\.woff2/g));
  assert(files.size > 0, `找不到 ${entry} 引用的字体`);
  for (const path of files) {
    const bytes = readFileSync(join(root, dirname(file), path));
    const [copyright, version] = fontNames(bytes);
    assert(document.includes(copyright) && document.includes(`(${version})`), `需核对 ${path} 署名和版本`);
    fontHashes.push(digest(bytes));
  }
}
assert.equal(read(`${output}/lxgw-wenkai-webfont.txt`), read("node_modules/lxgw-wenkai-screen-webfont/LICENSE"));
if (flags.includes("--media")) {
  const media = join(root, ".next/static/media");
  const files = readdirSync(media).filter((path) => path.endsWith(".woff2"));
  const built = files.map((path) => digest(readFileSync(join(media, path))));
  assert.deepEqual(built.sort(), fontHashes.sort(), "构建字体与已核对文件不一致");
}

// Expand the Radix components imported by the dashboard, not every re-export.
const radix = new Map(
  Array.from(
    read("node_modules/radix-ui/dist/index.mjs").matchAll(/import \* as (\w+) from "([^"]+)"/g),
    ([, symbol, pkg]) => [symbol, pkg],
  ),
);
const components = new Set();
for (const file of readdirSync(join(root, "src"), { recursive: true })) {
  if (!/\.tsx?$/.test(file)) continue;
  for (const [, imports] of read(join("src", file)).matchAll(/import\s*\{([^{}]+)\}\s*from\s*["']radix-ui["']/g)) {
    for (const item of imports.split(",").filter((part) => part.trim())) {
      const pkg = radix.get(item.trim().split(/\s+/)[0]);
      assert(pkg, `请核对 Radix 导出 ${item}`);
      components.add(pkg);
    }
  }
}
assert(components.size, "未识别 Radix 入口");
const packages = new Set();
const notices = new Map();
function add(source, body) {
  const text = body
    .replaceAll("\r\n", "\n")
    .replace(/[ \t]+$/gm, "")
    .trim();
  assert(text, `许可内容为空 ${source}`);
  if (!notices.has(text)) notices.set(text, []);
  notices.get(text).push(source);
}

function collect(name) {
  if (packages.has(name)) return;
  const dir = `node_modules/${name}`;
  const pkg = json(`${dir}/package.json`);
  const version = lock[dir]?.version;
  assert.equal(pkg.name, name);
  assert.equal(pkg.version, version, `${name} 版本与锁文件不一致`);
  assert.equal(pkg.license, lock[dir].license, `${name} 许可与锁文件不一致`);
  packages.add(name);
  if (fontPackages.has(name)) return;

  const files = readdirSync(join(root, dir)).filter((file) => /^(license|notice|copyrightnotice)(\.\w+)?$/i.test(file));
  if (!files.length && name === "react-remove-scroll-bar") {
    assert.equal(pkg.license, "MIT");
    assert(read(`${dir}/README.md`).includes("# License\nMIT"));
    add(
      `${name}@${version} / package.json, README.md`,
      `Author: ${pkg.author.split(" <")[0]}\n${pkg.repository}\nMIT (see the terms under react-remove-scroll). No separate license file in this package.`,
    );
  } else {
    assert(files.length, `请补查 ${name} 的许可`);
    for (const file of files.sort()) add(`${name}@${version} / ${file}`, read(`${dir}/${file}`));
  }

  // shadcn is used for CSS. The browser-facing parts of Next are listed separately.
  if (name === "shadcn" || name === "next") return;
  const deps = name === "radix-ui" ? components : Object.keys(pkg.dependencies ?? {});
  for (const dep of [...deps].sort()) {
    assert(!lock[`${dir}/node_modules/${dep}`], `需单独核对 ${name} 内嵌的 ${dep}`);
    collect(dep);
  }
}

add("Studio Admin / LICENSE.studio-admin", read("LICENSE.studio-admin"));
const app = json("package.json");
assert.deepEqual(app.dependencies, lock[""].dependencies);
for (const name of [...Object.keys(app.dependencies), "tailwindcss", "tw-animate-css", "@swc/helpers"].sort()) {
  collect(name);
}

const next = `next@${lock["node_modules/next"].version}`;
for (const module of ["react", "react-dom", "react-server-dom-turbopack", "scheduler", "process", "picomatch"]) {
  const file = `dist/compiled/${module}/LICENSE`;
  add(`${next} / ${file}`, read(`node_modules/next/${file}`));
}
const formatURL = "dist/shared/lib/router/utils/format-url.js";
const notice = read(`node_modules/next/${formatURL}`)
  .split('"use strict"')[0]
  .replace(/^\/\/ ?/gm, "");
assert(notice.includes("Copyright Joyent") && notice.includes("SOFTWARE."));
add(`${next} / ${formatURL}`, notice);

const polyfill = "dist/build/polyfills/polyfill-nomodule.js";
const core = read(`node_modules/next/${polyfill}`).match(
  /version:"([^"]+)",mode:"global",copyright:"([^"]+)",license:"(https:\/\/github\.com\/zloirock\/core-js\/[^"]+)"/,
);
assert(core, "请核对 Next 的 core-js 声明");
add(`${next} / ${polyfill}`, `core-js ${core[1]}\n${core[2]}\n${core[3]}`);

for (const module of ["aria-hidden", "dom"]) {
  const file = `dist/${module}.mjs.map`;
  const map = json(`node_modules/@radix-ui/utils/${file}`);
  const credits = map.sourcesContent.join("\n").match(/\/\*\*[^/]*?(?:Lifted from|Fork of)[\s\S]*?\*\//);
  assert(credits?.[0].includes("MIT License"), `请核对 ${file} 中的署名`);
  add(`@radix-ui/utils@${lock["node_modules/@radix-ui/utils"].version} / ${file}`, credits[0]);
}
const credits = read("node_modules/cn/README.md").split("## Credits")[1];
assert(credits?.includes("tailwind-merge"));
add(`cn@${lock["node_modules/cn"].version} / README.md (Credits)`, credits);

const sections = Array.from(notices, ([body, sources]) => `${sources.sort().join("\n")}\n\n${body}`);
const header = "电力云平台 · 后台前端第三方声明\n\n相同声明合并列出来源。字体许可另见同目录的字体文件。";
const text = `${[header, ...sections].join("\n\n------------------------------------------------------------\n\n")}\n`;
const file = `${output}/runtime.txt`;
if (flags.includes("--write")) writeFileSync(join(root, file), text);
assert(read(file) === text, "声明有差异，复核后可使用 --write 更新 runtime.txt");
console.log(`已核对 ${packages.size} 个锁定包，${fontHashes.length} 个字体文件，${sections.length} 组声明。`);
