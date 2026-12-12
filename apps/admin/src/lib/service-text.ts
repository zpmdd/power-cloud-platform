// 与服务端 str.strip() 对齐。U+0085 和四种分隔符会去掉，U+FEFF 保留。
// biome-ignore lint/suspicious/noControlCharactersInRegex: Python 将 U+001C 到 U+001F 识别为空白。
const boundary = /[\p{White_Space}\u001c-\u001f]/u;

function strip(text: string, removeBom: boolean) {
  const blank = (ch: string) => boundary.test(ch) || (removeBom && ch === "\uFEFF");
  let start = 0;
  let end = text.length;
  while (start < end && blank(text[start])) start++;
  while (end > start && blank(text[end - 1])) end--;
  return text.slice(start, end);
}

// 对已按原文提交的内容，核对时只去掉服务端会删除的字符。
export const stripServiceText = (value: string) => strip(value, false);

// 原先使用 trim() 的表单继续清理首尾的字节序标记，避免空白通过必填校验。
export const trimFormText = (value: string) => strip(value, true);
