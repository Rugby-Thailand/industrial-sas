type Frame = HTMLCanvasElement | OffscreenCanvas;
type Detection = { rawValue: string };
type NativeDetector = new (options: { formats: string[] }) => {
  detect(frame: Frame): Promise<Detection[]>;
};
const NATIVE_READ_TIMEOUT_MS = 750;

/** Reuse the browser's detector for the life of the current scan. */
export function createNativeLocationBarcodeReader(signal?: AbortSignal) {
  const { BarcodeDetector } = globalThis as typeof globalThis & {
    BarcodeDetector?: NativeDetector;
  };
  if (!BarcodeDetector) return;
  try {
    const detector = new BarcodeDetector({ formats: ["code_128", "qr_code"] });
    let timedOut = false;
    return async (frame: Frame): Promise<string[]> => {
      if (timedOut || signal?.aborted) return [];
      let stopWaiting!: () => void;
      const cancellation = new Promise<Detection[]>((resolve) => {
        stopWaiting = () => resolve([]);
      });
      // The native API cannot cancel a read. Stop submitting frames if it stalls.
      const timeout = setTimeout(() => {
        timedOut = true;
        stopWaiting();
      }, NATIVE_READ_TIMEOUT_MS);
      signal?.addEventListener("abort", stopWaiting, { once: true });
      try {
        const readings = await Promise.race([
          cancellation,
          detector.detect(frame),
        ]);
        return [
          ...new Set(
            readings.map(({ rawValue }) => rawValue.trim()).filter(Boolean),
          ),
        ];
      } catch {
        return [];
      } finally {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", stopWaiting);
      }
    };
  } catch {
    // Keep the portable reader available if the browser cannot start its detector.
    return;
  }
}
