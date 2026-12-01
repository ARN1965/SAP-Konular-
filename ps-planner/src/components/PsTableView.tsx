import { useMemo } from 'react';
import * as XLSX from 'xlsx';
import { useStore } from '../store';
import { SHEET_MAIN, exportToWorkbook } from '../lib/excel';
import { excelSerialToISO, monthLabel, ymOf } from '../lib/dates';
import { fmt } from './ui';

type Cell = string | number | null;

const isoLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Excel'e aktarılacak "PS Tasarım" sayfasının birebir önizlemesi (salt okunur). */
export function PsTableView() {
  const { project } = useStore();
  const aoa = useMemo(() => {
    const wb = exportToWorkbook(project);
    return XLSX.utils.sheet_to_json<Cell[]>(wb.Sheets[SHEET_MAIN], { header: 1, raw: true, defval: null, blankrows: false });
  }, [project]);
  const [head, ...body] = aoa;
  const ncol = head.length;
  return (
    <div className="page" style={{ maxWidth: 'none' }}>
      <h2>PS tablosu</h2>
      <p className="lead">
        Excel'e aktaracağınız SAP PS düzeninin önizlemesidir (WBS | Tanımı | Malzeme Tanımı | Taks Tipi | Task Süre | … | aylık sütunlar). Düzenleme için Plan sekmesini kullanın; bu tablo otomatik güncellenir.
      </p>
      <div className="load-wrap" style={{ height: 'calc(100vh - 220px)', minHeight: 220 }}>
        <table className="grid pstable">
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={i} className={i >= 14 ? 'num' : ''}>
                  {i >= 14 && typeof h === 'number'
                    ? monthLabel(ymOf(excelSerialToISO(h)))
                    : i >= 14 && (h as unknown) instanceof Date
                      ? monthLabel(ymOf(isoLocal(h as unknown as Date)))
                      : String(h ?? '')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((r, ri) => (
              <tr key={ri} className={r[0] ? 'wbs-row' : ''}>
                {Array.from({ length: ncol }, (_, i) => {
                  const v = r[i];
                  const isNum = typeof v === 'number';
                  const text = v === null || v === undefined ? '' : isNum ? (i === 8 ? String(v) : fmt(v, Number.isInteger(v) ? 0 : 2)) : String(v);
                  return (
                    <td key={i} className={isNum && i !== 8 ? 'num' : ''} style={i === 1 ? { minWidth: 180 } : undefined}>
                      {text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
