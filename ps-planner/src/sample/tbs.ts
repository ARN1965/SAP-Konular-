import tbsXml from './tbs.xml?raw';
import { importMsdpi, type MsImportResult } from '../lib/msproject';

/** "TBS Dijitalleşme Projesi-V2.mpp" dosyasının MSPDI karşılığından hazır proje (çalışma saatleri MPP ile aynı, birim maliyet 0). */
export function loadTbsProject(): MsImportResult {
  return importMsdpi(tbsXml, 'TBS Dijitalleşme Projesi-V2');
}
