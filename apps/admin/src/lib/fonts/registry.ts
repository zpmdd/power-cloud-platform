// Only bundle local font packages so the dashboard can build and run offline.
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import { GeistSerif } from "geist/font/serif/variable";

import { fontKeys, fontLabels } from "./options";

const fonts = { geist: GeistSans, geistMono: GeistMono, geistSerif: GeistSerif };

export const fontVars = Object.values(fonts)
  .map((font) => font.variable)
  .join(" ");
export const fontOptions = fontKeys.map((key) => ({
  key,
  label: fontLabels[key],
  stack: fonts[key].style.fontFamily,
  family: fonts[key].style.fontFamily.split(",")[0].trim(),
}));
