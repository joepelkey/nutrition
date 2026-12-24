// Reads barcodes with the camera, using the reader built into Chrome on Android.
import { normaliseBarcode } from './barcode.js';

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];

async function makeReader() {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices) return null;
  const supported = await BarcodeDetector.getSupportedFormats();
  const formats = FORMATS.filter((f) => supported.includes(f));
  return formats.length ? new BarcodeDetector({ formats }) : null;
}

let stopCurrent = () => {};
export const stopScanning = () => stopCurrent();

// Shows the camera in `video` and calls `onCode` once with the first barcode read.
// Resolves to 'scanning', 'stopped', 'unsupported', 'blocked' or 'no-camera'.
export async function startScanning(video, onCode) {
  stopCurrent();
  let running = true;
  let stream;
  stopCurrent = () => {
    running = false;
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  };

  let reader;
  try {
    reader = await makeReader();
    if (!running) return 'stopped';
    if (!reader) return 'unsupported';
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    if (!running) {
      stream.getTracks().forEach((track) => track.stop()); // Closed while permission was being asked.
      return 'stopped';
    }
    video.srcObject = stream;
    await video.play();
  } catch (error) {
    if (!running) return 'stopped';
    console.error(error);
    stopCurrent();
    return error.name === 'NotAllowedError' ? 'blocked' : 'no-camera';
  }

  (async () => {
    let previous = null;
    while (running) {
      const found = await reader.detect(video).catch(() => []);
      if (!running) return;
      const code = found.map((f) => normaliseBarcode(f.rawValue)).find(Boolean) ?? null;
      // Two matching reads in a row, so one blurry frame can't pick the wrong food.
      if (code && code === previous) {
        stopCurrent();
        navigator.vibrate?.(60);
        onCode(code);
        return;
      }
      previous = code ?? previous;
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  })();
  return 'scanning';
}
