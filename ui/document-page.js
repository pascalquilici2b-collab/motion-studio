import { getDocument, GlobalWorkerOptions } from './pdf.mjs';

GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.mjs', import.meta.url).href;
let encoded = '', chunkSize = 0, used = false;

window.documentPage = Object.freeze({
  async render({ page, maxPages, maxEdge, maxPixels, maxBase64, chunk }) {
    if (used) return { error: 'DOCUMENT_RENDER' };
    used = true;
    let task, canvas;
    try {
      task = getDocument({
        url: new URL('./original.pdf', import.meta.url).href,
        verbosity: 0, isEvalSupported: false, enableXfa: false,
        useSystemFonts: false, useWorkerFetch: true, useWasm: true,
        standardFontDataUrl: new URL('./standard_fonts/', import.meta.url).href,
        cMapUrl: new URL('./cmaps/', import.meta.url).href, cMapPacked: true,
        wasmUrl: new URL('./wasm/', import.meta.url).href,
        iccUrl: new URL('./iccs/', import.meta.url).href,
        disableRange: true, disableStream: true, disableAutoFetch: true,
        stopAtErrors: true, maxImageSize: 32 * 1024 ** 2,
        canvasMaxAreaInBytes: maxPixels * 4
      });
      const pdf = await task.promise;
      // Also reject encryption with an empty password, which PDF.js can open
      // without raising PasswordException. Unencrypted documents return null.
      if (await pdf.getPermissions() !== null) return { error: 'DOCUMENT_ENCRYPTED' };
      // With enableXfa:false, PDF.js can report isPureXfa:false even for an
      // XFA-only form. Its form metadata still identifies XFA; refuse it rather
      // than successfully exporting the empty static fallback page.
      if (pdf.isPureXfa || (await pdf.getMetadata()).info?.IsXFAPresent) return { error: 'DOCUMENT_XFA' };
      const pages = pdf.numPages;
      if (!Number.isSafeInteger(pages) || pages < 1 || pages > maxPages) return { error: 'DOCUMENT_PAGES' };
      if (page > pages) return { error: 'DOCUMENT_PAGE_RANGE', pages };
      const selected = await pdf.getPage(page);
      const natural = selected.getViewport({ scale: 1 });
      if (!Number.isFinite(natural.width) || !Number.isFinite(natural.height) || natural.width <= 0 || natural.height <= 0) {
        return { error: 'DOCUMENT_DIMENSIONS' };
      }
      // Normalize by the longer edge first, so even enormous MediaBoxes cannot
      // overflow an intermediate width*height calculation.
      let scale = maxEdge / Math.max(natural.width, natural.height);
      const area = (natural.width * scale) * (natural.height * scale);
      scale *= Math.min(1, Math.sqrt(maxPixels / area));
      const viewport = selected.getViewport({ scale });
      const width = Math.max(1, Math.floor(viewport.width));
      const height = Math.max(1, Math.floor(viewport.height));
      if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || Math.max(width, height) > maxEdge || width * height > maxPixels) {
        return { error: 'DOCUMENT_DIMENSIONS' };
      }
      canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { alpha: false });
      // Canvas only: no viewer, scripting/annotation layer or interactive forms.
      await selected.render({ canvasContext: context, viewport, background: '#ffffff' }).promise;
      const data = canvas.toDataURL('image/png');
      if (!data.startsWith('data:image/png;base64,') || data.length - 22 > maxBase64) return { error: 'DOCUMENT_RENDER' };
      encoded = data.slice(22);
      chunkSize = chunk;
      return { pages, width, height, length: encoded.length };
    } catch (e) {
      encoded = '';
      return { error: e.name === 'PasswordException' ? 'DOCUMENT_ENCRYPTED' : 'DOCUMENT_RENDER' };
    } finally {
      if (canvas) { canvas.width = 0; canvas.height = 0; }
      await task?.destroy();
    }
  },
  chunk(offset) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= encoded.length || offset % chunkSize) return '';
    return encoded.slice(offset, offset + chunkSize);
  }
});
