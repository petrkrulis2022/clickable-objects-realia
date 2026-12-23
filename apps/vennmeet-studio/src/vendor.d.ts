// PDF.js from vendor/pdfjs/ (src/slides.ts types what it uses), and Vite's "?url" imports (a file's address).
declare module "*/pdf.min.mjs" {
  const pdfjs: unknown;
  export = pdfjs;
}
declare module "*?url" {
  const url: string;
  export default url;
}
