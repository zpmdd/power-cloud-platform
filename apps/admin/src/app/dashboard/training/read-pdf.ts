// 记录缩放前的阅读位置。跨页时保留本页页首在窗口中的位置，页内则保留正文偏移。
export function readingPosition(
  panel: Pick<HTMLElement, "scrollTop" | "clientHeight" | "scrollHeight">,
  page: Pick<HTMLElement, "offsetTop" | "offsetHeight">,
) {
  if (panel.scrollTop <= 0) return () => 0;
  if (panel.scrollHeight - panel.clientHeight - panel.scrollTop <= 1) {
    return () => panel.scrollHeight - panel.clientHeight;
  }
  const offset = panel.scrollTop - page.offsetTop;
  const height = () => (offset < 0 ? panel.clientHeight : page.offsetHeight);
  const fraction = offset / height();
  return () => page.offsetTop + fraction * height();
}

export async function readPdf(
  container: HTMLDivElement,
  file: Blob,
  signal: AbortSignal,
  onPage: (page: number) => void,
  failed: () => void,
) {
  // 阅读器依赖核心库在浏览器中初始化的 pdfjsLib。
  const { AnnotationEditorType, AnnotationMode, GlobalWorkerOptions, getDocument } = await import("pdfjs-dist");
  const { EventBus, PDFViewer } = await import("pdfjs-dist/web/pdf_viewer.mjs");
  const data = await file.arrayBuffer();
  signal.throwIfAborted();
  GlobalWorkerOptions.workerSrc = "/pdfjs/build/pdf.worker.min.mjs";
  const task = getDocument({
    data,
    cMapUrl: "/pdfjs/cmaps/",
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
    iccUrl: "/pdfjs/iccs/",
  });
  signal.addEventListener("abort", () => void task.destroy(), { once: true });
  const pdf = await task.promise;
  signal.throwIfAborted();
  const eventBus = new EventBus();
  const options = {
    container,
    eventBus,
    abortSignal: signal,
    annotationEditorMode: AnnotationEditorType.DISABLE,
    annotationMode: AnnotationMode.DISABLE,
    enableAutoLinking: false,
    enablePermissions: true,
    removePageBorders: true,
  };
  const viewer = new PDFViewer(options);
  let position = () => 0;
  const resize = new ResizeObserver(() => {
    if (!container.clientWidth || !container.clientHeight) return;
    // 适宽本身会触发位置更新，先留下原位置。重新设置页码会跳回页首。
    const restore = position;
    viewer.currentScaleValue = "page-width";
    container.scrollTop = restore();
    viewer.update();
  });
  signal.addEventListener(
    "abort",
    () => {
      resize.disconnect();
      viewer.setDocument(null);
    },
    { once: true },
  );
  eventBus.on(
    "pagesinit",
    () => {
      viewer.currentScaleValue = "page-width";
      resize.observe(container);
    },
    { signal },
  );
  eventBus.on(
    "updateviewarea",
    () => {
      const page = viewer.getPageView(viewer.currentPageNumber - 1).div;
      if (page.offsetHeight && container.clientHeight) position = readingPosition(container, page);
    },
    { signal },
  );
  eventBus.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => onPage(pageNumber), { signal });
  eventBus.on(
    "pagerendered",
    ({ error }: { error?: unknown }) => {
      if (error) failed();
    },
    { signal },
  );
  viewer.setDocument(pdf);
  await viewer.pagesPromise;
  return viewer;
}
