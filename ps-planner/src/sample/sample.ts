import sampleB64 from '../sample/PS-Tasarim.xlsx?b64';
import { importFromXlsx, type ImportResult } from '../lib/excel';

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Ekteki "PS-Tasarım.xlsx" dosyasından örnek proje. */
export function loadSampleProject(): ImportResult {
  return importFromXlsx(base64ToBytes(sampleB64), 'Prototip Tasarım/Üretim Projesi');
}
