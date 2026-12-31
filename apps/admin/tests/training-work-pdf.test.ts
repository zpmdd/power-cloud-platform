import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { SummaryPager } from "../src/app/dashboard/training/materials";
import { OriginalPdf, Originals, turnPdfPage } from "../src/app/dashboard/training/photo-originals";
import { photoSession } from "../src/app/dashboard/training/photo-requests";
import { readingPosition } from "../src/app/dashboard/training/read-pdf";
import { RecordDetailLayout } from "../src/app/dashboard/training/records";
import { hasPhotoList, type PhotoDetail, uploadedOriginals } from "../src/app/dashboard/training/training-photo";
import { Dialog } from "../src/components/ui/dialog";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

function originalSample(): PhotoDetail {
  const uploadedAt = "2026-11-03T09:00:00+08:00";
  const photo = {
    id: "a".repeat(32),
    name: "虚构图片.jpg",
    mime: "image/jpeg",
    version: 2,
    position: 1,
    uploadedAt,
    size: 210,
    sha256: "1".repeat(64),
  } as const;
  return {
    id: "virtual",
    stationId: "S1",
    date: "2026-11-02",
    project: "虚构项目组",
    title: "虚构培训",
    owner: "虚构讲师",
    attendees: 0,
    content: "虚构讲义",
    assessment: "",
    status: "planned",
    version: 4,
    updatedAt: uploadedAt,
    photoUploads: true,
    photos: [photo, { ...photo, id: "b".repeat(32), version: 4, name: "虚构图片乙.jpg" }],
    pdfs: [
      {
        ...photo,
        id: "c".repeat(32),
        name: "虚构培训记录.pdf",
        mime: "application/pdf",
        version: 3,
        size: 3220,
        sha256: "2".repeat(64),
      },
    ],
    attachments: [
      { name: "虚构进度图.svg", mime: "image/svg+xml", base64: "" },
      { name: "虚构摘要.pdf", mime: "application/pdf", base64: "" },
    ],
  };
}

test("同一条虚构培训的图片和 PDF 原件按版本合排，生成摘要单列", () => {
  const item = originalSample();
  assert.ok(hasPhotoList(item));
  assert.deepEqual(
    uploadedOriginals(item).map((row) => row.name),
    ["虚构图片.jpg", "虚构培训记录.pdf", "虚构图片乙.jpg"],
  );
});

test("虚构培训附件行的预览浮签保留文件名读屏标签，下载按钮沿用原标题", () => {
  const item = originalSample();
  const session = photoSession("operator", item.stationId);
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(Originals, { session, item })));
  const triggers = html.match(/<button\b[^>]*data-slot="tooltip-trigger"[^>]*>/g) ?? [];
  assert.deepEqual(
    triggers.map((button) => /aria-label="([^"]+)"/.exec(button)?.[1]),
    ["预览原图 虚构图片.jpg", "预览PDF 原件 虚构培训记录.pdf", "预览原图 虚构图片乙.jpg"],
  );
  assert.doesNotMatch(html, /title="预览"/);
  assert.equal(html.match(/title="下载"/g)?.length, 3);
});

test("虚构培训长文和单件表同在可聚焦滚动区，标题和关闭按钮留在区外", () => {
  const sample = originalSample();
  const item = { ...sample, id: "0123456789abcdef".repeat(2), version: 2, photos: sample.photos.slice(0, 1), pdfs: [] };
  const session = photoSession("operator", item.stationId);
  const detail = createElement(
    RecordDetailLayout,
    { record: item, busy: false, onClose: () => undefined },
    "虚构色卡练习\n".repeat(10),
    "\n虚构末行",
    createElement(Originals, { session, item }),
  );
  const html = renderToStaticMarkup(
    createElement(TooltipProvider, null, createElement(Dialog, { open: true }, detail)),
  );
  const [header, body, footer] = html.split(/<section\b|<\/section>/);
  assert.match(header, /查看月度培训工作填报/);
  assert.match(header, /培训号 V2<\/span>/);
  assert.ok(header.includes(`>${item.id}</span>`));
  assert.match(body, /aria-label="培训详情与附件"/);
  assert.match(body, /tabindex="0"/i);
  assert.match(body, /overflow-y-auto/);
  assert.match(body, /虚构色卡练习\n\n虚构末行/);
  assert.ok(body.includes(`>${item.photos[0].id}</span>`));
  assert.match(body, /aria-label="预览原图 虚构图片\.jpg"/);
  assert.match(footer, />关闭<\/button>/);
});

test("上传原件独立使用可聚焦的连续阅读区，加载时不以生成摘要或浏览器插件占位", () => {
  const html = renderToStaticMarkup(
    createElement(OriginalPdf, {
      file: new Blob([], { type: "application/pdf" }),
      url: "blob:demo",
      name: "虚构培训记录.pdf",
    }),
  );
  assert.match(html, /href="\/pdfjs\/web\/pdf_viewer.css"/);
  assert.match(html, /role="document" aria-label="培训 PDF 原件 虚构培训记录.pdf" tabindex="0"/i);
  assert.match(html, /role="status">正在加载 PDF 原件/);
  assert.doesNotMatch(html, /<object|生成摘要/);
});

test("虚构原件首屏、跨页、第二页正文和末尾随放大还原保留阅读位置", () => {
  const panel = { scrollTop: 0, clientHeight: 400, scrollHeight: 1220 };
  const second = { offsetTop: 610, offsetHeight: 600 };
  const first = readingPosition(panel, { offsetTop: 0, offsetHeight: 600 });
  panel.scrollTop = 510;
  const between = readingPosition(panel, second);
  panel.scrollTop = 760;
  const inside = readingPosition(panel, second);
  panel.scrollTop = 820;
  const end = readingPosition(panel, second);

  Object.assign(panel, { clientHeight: 700, scrollHeight: 2420 });
  Object.assign(second, { offsetTop: 1210, offsetHeight: 1200 });
  assert.deepEqual([first(), between(), inside(), end()], [0, 1035, 1510, 1720]);
  panel.scrollTop = inside();
  const restore = readingPosition(panel, second);
  Object.assign(panel, { clientHeight: 400, scrollHeight: 1220 });
  Object.assign(second, { offsetTop: 610, offsetHeight: 600 });
  assert.equal(restore(), 760);
});

test("虚构培训生成摘要的首末页仅停用到达边界的按钮，页次连同长标题播报", () => {
  const headings = ["虚构培训安排", "虚构培训学习内容和效果评估记录"];
  for (const [index, heading] of headings.entries()) {
    const html = renderToStaticMarkup(
      createElement(SummaryPager, { index, count: headings.length, heading, change: () => undefined }),
    );
    const buttons = [...html.matchAll(/<button\b([^>]*)>([^<]*)<\/button>/g)];
    assert.deepEqual(
      buttons.map(([, attrs, text]) => [text, attrs.includes('disabled=""')]),
      [
        ["上一页", index === 0],
        ["下一页", index === 1],
      ],
    );
    assert.match(html, /aria-live="polite"/);
    assert.ok(html.replace(/<[^>]+>/g, "").includes(`第 ${index + 1} / 2 页 · ${heading}`));
  }
});

test("虚构原件翻到末页和首页时交给反向按钮，正文已有焦点时仍留在正文", () => {
  const body = {};
  const doc = { body, activeElement: body };
  function button(disabled: boolean) {
    return {
      ownerDocument: doc,
      disabled,
      isConnected: true,
      focus(options: FocusOptions) {
        assert.deepEqual(options, { preventScroll: true });
        doc.activeElement = this;
      },
    } as unknown as HTMLButtonElement;
  }
  const previous = button(true);
  const next = button(false);
  function turn(source: HTMLButtonElement, opposite: HTMLButtonElement) {
    turnPdfPage(source, opposite, () => {
      source.disabled = true;
      opposite.disabled = false;
      if (doc.activeElement === source) doc.activeElement = body;
      return true;
    });
  }

  doc.activeElement = next;
  turn(next, previous);
  assert.equal(doc.activeElement, previous);
  turn(previous, next);
  assert.equal(doc.activeElement, next);
  const page = {};
  doc.activeElement = page;
  turn(next, previous);
  assert.equal(doc.activeElement, page);
});
