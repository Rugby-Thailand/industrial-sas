export const barcodePreviewPort = Number(
  process.env.BARCODE_PREVIEW_PORT ?? 3219,
);
export const barcodePreviewUrl = `http://127.0.0.1:${barcodePreviewPort}`;
