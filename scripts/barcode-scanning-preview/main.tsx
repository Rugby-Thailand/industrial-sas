import { useState } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider, useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/IconButton";
import { ScanCodeInput } from "@/components/ui/ScanCodeInput";
import { Camera } from "lucide-react";
import { BarcodeFormat, QRCodeWriter } from "@zxing/library";
import { decodeBarcodeImage } from "@/features/finishedGoods/barcodeDecoder";
import { BarcodeCameraBox } from "@/features/finishedGoods/BarcodeCameraBox";
import {
  LocationImageReader,
  locationPhoto,
  type LocationPhoto,
} from "@/features/finishedGoods/jobScan/LocationImageReader";
import type { LocationImageResult } from "../../convex/model/finishedGoods/locationImage";
import { messagesFor } from "@/i18n/messages";
import "../../src/app/globals.css";

const fixtures = [
  { path: "/location-1.webp", expected: "F2-L28-1" },
  { path: "/location-18.webp", expected: "F2-L28-18" },
  { path: "/location-18.png", expected: "F2-L28-18" },
  { path: "/location-4-2.png", expected: "F1-L4-2" },
  { path: "/location-3-11.png", expected: "F1-L3-11" },
  { path: "/location-22-2.webp", expected: "F1-L22-2" },
];

declare global {
  interface Window {
    runBarcodePhotoRegression: () => Promise<unknown>;
    barcodeFixtureStreams: MediaStream[];
    barcodeFixtureConstraints: MediaStreamConstraints[];
    resizeBarcodeFixtureCamera: (width: number, height: number) => void;
    selectGeneratedBarcodePhoto: (
      kind: "qr" | "multiple" | "multiple-qr",
    ) => Promise<void>;
    locationAiResponse: LocationImageResult;
    locationAiDelay: number;
    locationAiCompleted: number;
    locationAiRequests: {
      length: number;
      prefix: string;
      width: number;
      height: number;
      sha256: string;
    }[];
  }
}
window.barcodeFixtureStreams = [];
window.barcodeFixtureConstraints = [];
// The provider port is deliberately synthetic; acquisition, preprocessing,
// candidate review and source switching use the real production components.
window.locationAiResponse = {
  ok: true,
  candidates: [{ code: "F1-L3-11", labelText: null }],
};
window.locationAiDelay = 0;
window.locationAiCompleted = 0;
window.locationAiRequests = [];

// Generated test images exercise QR compatibility and ambiguous photos using
// the real file-input path, rather than replacing the production decoder.
window.selectGeneratedBarcodePhoto = async (kind) => {
  const canvas = document.createElement("canvas");
  canvas.width = kind === "qr" ? 320 : kind === "multiple-qr" ? 680 : 3172;
  canvas.height = kind === "qr" || kind === "multiple-qr" ? 320 : 2048;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (kind === "qr" || kind === "multiple-qr") {
    for (const [index, code] of (kind === "qr"
      ? ["F1-L3"]
      : ["F1-L3", "F2-L4"]
    ).entries()) {
      const matrix = new QRCodeWriter().encode(
        code,
        BarcodeFormat.QR_CODE,
        320,
        320,
        new Map(),
      );
      context.fillStyle = "black";
      for (let y = 0; y < matrix.getHeight(); y++)
        for (let x = 0; x < matrix.getWidth(); x++)
          if (matrix.get(x, y)) context.fillRect(x + index * 360, y, 1, 1);
    }
  } else {
    for (const [index, fixture] of fixtures.slice(0, 2).entries()) {
      const image = new Image();
      image.src = fixture.path;
      await image.decode();
      context.drawImage(image, index * 1636, 0);
    }
  }
  const blob = await new Promise<Blob>((resolve) =>
    canvas.toBlob((value) => resolve(value!), "image/png"),
  );
  const files = new DataTransfer();
  files.items.add(new File([blob], `${kind}.png`, { type: "image/png" }));
  const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
  input.files = files.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
};

async function installFixtureCamera() {
  const camera = new URLSearchParams(location.search).get("camera");
  const fixture = fixtures.find((item) => item.path.slice(1) === camera);
  const sizes: Record<string, [number, number]> = {
    portrait: [480, 640],
    landscape: [640, 480],
    wide: [1280, 720],
  };
  const size = camera ? sizes[camera] : undefined;
  if (!fixture && !size) return;
  const image = fixture ? new Image() : undefined;
  if (image && fixture) {
    image.src = fixture.path;
    await image.decode();
  }
  Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
    configurable: true,
    value: async (constraints: MediaStreamConstraints) => {
      window.barcodeFixtureConstraints.push(constraints);
      const canvas = document.createElement("canvas");
      canvas.width = image?.naturalWidth ?? size![0];
      canvas.height = image?.naturalHeight ?? size![1];
      const context = canvas.getContext("2d")!;
      const draw = () => {
        if (image) context.drawImage(image, 0, 0);
        else {
          context.fillStyle = "#164e63";
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.fillStyle = "#a5f3fc";
          context.fillRect(0, 0, 30, canvas.height);
          context.fillRect(canvas.width - 30, 0, 30, canvas.height);
          context.fillRect(0, 0, canvas.width, 30);
          context.fillRect(0, canvas.height - 30, canvas.width, 30);
          context.fillStyle = "white";
          context.font = "28px sans-serif";
          context.fillText("Camera preview", 45, 75);
        }
      };
      window.resizeBarcodeFixtureCamera = (width, height) => {
        canvas.width = width;
        canvas.height = height;
        draw();
      };
      draw();
      const stream = canvas.captureStream(8);
      const timer = setInterval(draw, 125);
      for (const track of stream.getTracks()) {
        const stop = track.stop.bind(track);
        track.stop = () => {
          clearInterval(timer);
          stop();
        };
      }
      window.barcodeFixtureStreams.push(stream);
      return stream;
    },
  });
}
window.runBarcodePhotoRegression = async () => {
  const results = [];
  for (const fixture of fixtures) {
    const response = await fetch(fixture.path);
    const blob = await response.blob();
    const file = new File([blob], fixture.path, { type: blob.type });
    let codes: string[] = [];
    try {
      codes = await decodeBarcodeImage(file);
    } catch {
      // A missing result is a failing fixture, rather than a harness crash.
    }
    results.push({
      ...fixture,
      codes,
      pass: codes.length === 1 && codes[0] === fixture.expected,
    });
  }
  return results;
};

function LocationControls({
  ai,
  onAi,
  onScan,
}: {
  ai: boolean;
  onAi: () => void;
  onScan: () => void;
}) {
  const t = useTranslations("JobScan");
  return (
    <ScanCodeInput
      aria-label={t("searchLocation")}
      placeholder={t("searchPlaceholder")}
      scanLabel={t("scanCode")}
      onScan={onScan}
      trailingAction={
        <IconButton
          label={t("photoAi")}
          variant="ghost"
          className="size-11 shrink-0"
          aria-pressed={ai}
          onClick={onAi}
        >
          <Camera aria-hidden="true" className="size-5" />
        </IconButton>
      }
    />
  );
}

function App() {
  const locale =
    new URLSearchParams(location.search).get("locale") === "th" ? "th" : "en";
  const [codes, setCodes] = useState<string[]>([]);
  const [ai, setAi] = useState<{ photo?: LocationPhoto }>();
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={messagesFor(locale)}
      timeZone="Asia/Bangkok"
    >
      <main className="mx-auto max-w-xl space-y-4 p-4">
        <h1 className="text-xl font-semibold">Location scanning</h1>
        <p className="text-sm text-muted">
          {locale === "th"
            ? "ตัวอย่างการใช้งาน · ผล AI จำลอง"
            : "Interactive preview · Sample AI results"}
        </p>
        <LocationControls
          ai={Boolean(ai)}
          onAi={() => setAi(ai ? undefined : {})}
          onScan={() => setAi(undefined)}
        />
        {ai ? (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) setAi(undefined);
            }}
          >
            <DialogContent
              size="camera"
              closeLabel={messagesFor(locale).JobScan.closePhotoAi}
            >
              <DialogHeader>
                <DialogTitle>
                  {messagesFor(locale).JobScan.locationAiTitle}
                </DialogTitle>
                <DialogDescription>
                  {messagesFor(locale).JobScan.photoAi}
                </DialogDescription>
              </DialogHeader>
              <LocationImageReader
                closeControl={false}
                retryOverPhoto={
                  new URLSearchParams(location.search).get("presentation") ===
                  "jobScan"
                }
                {...(ai.photo ? { initialPhoto: ai.photo } : {})}
                extract={async (imageDataUrl) => {
                  const bitmap = await createImageBitmap(
                    await (await fetch(imageDataUrl)).blob(),
                  );
                  window.locationAiRequests.push({
                    length: imageDataUrl.length,
                    prefix: imageDataUrl.slice(0, 23),
                    width: bitmap.width,
                    height: bitmap.height,
                    sha256: Array.from(
                      new Uint8Array(
                        await crypto.subtle.digest(
                          "SHA-256",
                          new TextEncoder().encode(imageDataUrl),
                        ),
                      ),
                      (byte) => byte.toString(16).padStart(2, "0"),
                    ).join(""),
                  });
                  bitmap.close();
                  const result = window.locationAiResponse;
                  await new Promise((resolve) =>
                    setTimeout(resolve, window.locationAiDelay),
                  );
                  window.locationAiCompleted++;
                  return result;
                }}
                onConfirm={(code) => {
                  setCodes((items) => [...items, code]);
                  setAi(undefined);
                }}
                onClose={() => setAi(undefined)}
              />
            </DialogContent>
          </Dialog>
        ) : (
          <BarcodeCameraBox
            mode="LOCATION"
            preferCameraFallback
            presentation={
              new URLSearchParams(location.search).get("presentation") ===
              "jobScan"
                ? "expanded"
                : "default"
            }
            startOnMount={new URLSearchParams(location.search).has("camera")}
            stopAfterScan={new URLSearchParams(location.search).has("camera")}
            onCode={(code) => setCodes((items) => [...items, code])}
            onReadWithAi={(file, crop) =>
              setAi(file ? { photo: locationPhoto(file, crop) } : {})
            }
          />
        )}
        <output aria-label="Decoded codes">{codes.join(", ")}</output>
      </main>
    </NextIntlClientProvider>
  );
}
void installFixtureCamera().then(() =>
  createRoot(document.getElementById("root")!).render(<App />),
);
