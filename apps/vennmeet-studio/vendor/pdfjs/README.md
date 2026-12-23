# PDF.js, vendored

`pdf.min.mjs` and `pdf.worker.min.mjs` from **pdfjs-dist 6.5.438**, the **legacy** build (it brings what older browsers lack, e.g. `Uint8Array.prototype.toHex`, which the modern build needs: Chrome 140+) (Mozilla, Apache-2.0; `LICENSE` here), unchanged.
The studio draws a teacher's PDF slides with it (`src/slides.ts`). It is loaded only when a PDF is added, so it is
a separate file in the build and costs nothing otherwise.

Kept here rather than as a package dependency so it can be added without reinstalling the workspace.

- Source: https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz (`package/legacy/build/`)
- Integrity (the tarball): `sha512-vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==`

To update: `npm pack pdfjs-dist@<version>` in an empty folder, check `npm view pdfjs-dist@<version> dist.integrity`
against the tarball, copy the two files and `LICENSE` here, and change the version above.
