import sampleB64 from '../sample/PS-Tasarim.xlsx?b64';
import { importFromXlsx, type ImportResult } from '../lib/excel';
import { shiftProject } from '../lib/shift';

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Ekteki "PS-Tasarım.xlsx" dosyasından örnek proje; kullanıcı isteğiyle 01.01.2027'den başlayacak şekilde kaydırılmıştır. */
export const SAMPLE_START = '2027-01-01';

export function loadSampleProject(): ImportResult {
  const r = importFromXlsx(base64ToBytes(sampleB64), 'Prototip Tasarım/Üretim Projesi');
  return { ...r, project: shiftProject(r.project, SAMPLE_START) };
}
