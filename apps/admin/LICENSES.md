# 电力云平台后台第三方声明

后台基于 Studio Admin 适配。原作者 Mohammed Arham Khan 的 [MIT 许可](LICENSE.studio-admin) 随源码保留，也收录在[前端运行依赖声明](public/licenses/runtime.txt)中。交付静态资源时请同时保留 [public/licenses](public/licenses) 目录，并检查部署后的 `/licenses/runtime.txt` 和各字体许可文件能否访问。

## 字体

中文字体入口见 [dashboard/layout.tsx](src/app/dashboard/layout.tsx)，Geist 入口见 [fonts/registry.ts](src/lib/fonts/registry.ts)。字库版本和署名取自入口引用的 WOFF2 文件的 OpenType `name` 表。包版本取自 [package-lock.json](package-lock.json)，两类版本分别记录。

| 字体 | npm 包及来源 | 字库版本与声明 |
| --- | --- | --- |
| Noto Sans SC | `@fontsource-variable/noto-sans-sc@5.3.2` 的 `wght.css`、`metadata.json`、`LICENSE` | 2.004-H2，Adobe，保留名称 `Source`，见 [OFL 1.1](public/licenses/noto-sans-and-serif-sc.txt) |
| Noto Serif SC | `@fontsource-variable/noto-serif-sc@5.3.2` 的同名文件 | 2.003-H1，Adobe，见 [OFL 1.1](public/licenses/noto-sans-and-serif-sc.txt) |
| 霞鹜文楷屏幕版 | `lxgw-wenkai-screen-webfont@1.7.0` 的 `lxgwwenkaiscreen.css`、`VERSION`、`OFL.txt` 和 `LICENSE` | 字库 1.250，包内 VERSION 为 v1.250.2。LXGW 与 The Klee Project Authors 的[字体声明及 OFL 1.1](public/licenses/lxgw-wenkai-screen.txt)和 Chawye Hsu 的[封装 MIT 许可](public/licenses/lxgw-wenkai-webfont.txt)分别保留 |
| Geist、Geist Mono、Geist Serif | `geist@1.9.2` 的 `dist/sans.js`、`dist/mono.js`、`dist/serif-variable.js` 和 `LICENSE.txt` | 分别为 1.900、1.900、1.003，见[字库署名及 OFL 1.1](public/licenses/geist.txt) |

两份 Noto 的包内许可文件相同，因此共用一份正文并保留原有的 Google Inc. 标记。Geist 同时保留各字库署名和包内许可声明。

## 培训 PDF 原件阅读器

浏览器使用 `pdfjs-dist@6.5.438`（Apache-2.0）。主许可见 [runtime.txt](public/licenses/runtime.txt)，并随构建生成的 `public/pdfjs/LICENSE` 保留。交付时请保留整个 `public/pdfjs/` 目录。

- 阅读器样式来自 `web/pdf_viewer.css`。生成时保留版权头，标明修改，将根选择器和规则限制在培训阅读区域。相对引用的图像随 `web/images/` 提供。
- 字符映射、字体、色彩配置和图像解码组件随附各自声明，见 `cmaps/LICENSE`、`standard_fonts/LICENSE_*`、`iccs/LICENSE`、`wasm/LICENSE_*`。本阅读器未启用 PDF 脚本执行，未复制 QuickJS 组件。
- 锁文件内的 `@napi-rs/canvas` 及平台包来自 PDF.js 的可选依赖，浏览器阅读区使用浏览器画布。

## 前端运行依赖

[汇编](public/licenses/runtime.txt)按来源列出包名、版本和包内文件路径。正文一致的文件共用一段，保留不同版权行。包含 Lucide 的 ISC 声明、Feather 衍生图标列表与 MIT 条款、tslib 的版权通知、Radix 工具中的署名和 cn 的来源说明。

- 范围从 `package.json` 中的直接依赖、Tailwind CSS、tw-animate-css 及 SWC helpers 开始。Radix 按源码实际命名导入展开组件，普通包递归读取已安装的 dependencies。shadcn 只引入样式，未展开其命令行工具链。
- Next.js 保留框架许可及选定的内嵌客户端组件，包括 React、React DOM、React Server DOM Turbopack、Scheduler、process、picomatch 和 URL 格式化代码。兼容脚本中的 core-js 3.38.1 记录了版权行和[对应版本的许可链接](https://github.com/zloirock/core-js/blob/v3.38.1/LICENSE)，本地该脚本没有独立许可全文。
- `react-remove-scroll-bar@2.3.8` 的包清单和 README 标明 MIT，安装包未附独立许可文件。汇编列出作者和仓库，并指向已有的 MIT 条款。若交付需要独立原件，请按对应版本核对这两项。
- 此清单面向后台浏览器端，未逐段分析最终 JavaScript 包。分发服务端、容器或依赖目录时应另查目标产物，尤其是锁文件中的可选 `@img/sharp-*` 平台包和 `caniuse-lite` 数据。第三方声明各自对应其来源，不对电力云平台自身的授权或销售范围作声明。

## 离线复核

在本目录使用 Node.js 22 以上版本和与锁文件匹配的已安装依赖执行。脚本使用 Node.js 内置模块，默认只读。它核对包名、版本与许可字段，检查字体版权、版本与原许可正文，重新汇编并比对运行依赖声明。已有生产构建时可增加 `--media`，逐个比较已引用字体和 `.next/static/media` 中 WOFF2 的 SHA-256。

```sh
node scripts/check-licenses.mjs
node scripts/check-licenses.mjs --media
```

升级依赖后，先复核导入入口、嵌入式声明、包内许可及版本变化。用 `node scripts/check-licenses.mjs --write` 更新 `runtime.txt`，再检查差异。字体声明须对照字库单独更新。
