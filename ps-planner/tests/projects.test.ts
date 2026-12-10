import { describe, expect, it } from 'vitest';
import { emptyIndex, findByHash, hashFor, LEGACY_KEY, migrateLegacy, projKey, readIndex, removeProject, saveProjectJson, withProject, writeIndex, type KV } from '../src/lib/projects';

function mem(): KV & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

describe('çoklu proje depolaması', () => {
  it('eski tek proje kaydı ilk proje olarak taşınır, eski anahtar korunur', () => {
    const kv = mem();
    const legacy = JSON.stringify({ version: 1, name: 'Prototip Projesi', nodes: [] });
    kv.setItem(LEGACY_KEY, legacy);
    const m = migrateLegacy(kv)!;
    expect(m.id).toBe('p1');
    expect(m.idx.order).toEqual(['p1']);
    expect(m.idx.meta.p1.name).toBe('Prototip Projesi');
    expect(kv.getItem(projKey('p1'))).toBe(legacy);
    expect(kv.getItem(LEGACY_KEY)).toBe(legacy);
    expect(readIndex(kv)?.current).toBe('p1');
  });

  it('kayıt yoksa ya da bozuksa migrasyon yapılmaz', () => {
    expect(migrateLegacy(mem())).toBeNull();
    const kv = mem();
    kv.setItem(LEGACY_KEY, '{bozuk');
    expect(migrateLegacy(kv)).toBeNull();
  });

  it('her proje ayrı kaydedilir, silinince dizinden ve depodan kalkar', () => {
    const kv = mem();
    let idx = emptyIndex();
    idx = saveProjectJson(kv, idx, 'a', '{"x":1}', 'Alfa');
    idx = saveProjectJson(kv, idx, 'b', '{"x":2}', 'Beta');
    idx = { ...idx, current: 'a' };
    writeIndex(kv, idx);
    expect(kv.getItem(projKey('a'))).toBe('{"x":1}');
    expect(kv.getItem(projKey('b'))).toBe('{"x":2}');
    const after = removeProject(kv, idx, 'a');
    expect(after.order).toEqual(['b']);
    expect(after.current).toBe('b');
    expect(kv.getItem(projKey('a'))).toBeNull();
    expect(readIndex(kv)?.order).toEqual(['b']);
  });

  it('dizin, kaydı olmayan projeleri atar', () => {
    const kv = mem();
    let idx = withProject(withProject(emptyIndex(), 'a', 'A'), 'b', 'B');
    idx = { ...idx, current: 'a' };
    writeIndex(kv, idx);
    kv.setItem(projKey('b'), '{}');
    const r = readIndex(kv)!;
    expect(r.order).toEqual(['b']);
    expect(r.current).toBe('b');
  });

  it('#proje= bağlantısı ad ya da kimlikle projeyi bulur', () => {
    const idx = withProject(withProject(emptyIndex(), 'p1', 'Prototip Tasarım/Üretim'), 'tbs', 'TBS Dijitalleşme Projesi-V2');
    expect(findByHash(idx, hashFor('TBS Dijitalleşme Projesi-V2'))).toBe('tbs');
    expect(findByHash(idx, '#proje=tbs')).toBe('tbs');
    expect(findByHash(idx, '#proje=tbs dijital')).toBe('tbs');
    expect(findByHash(idx, '#proje=prototip')).toBe('p1');
    expect(findByHash(idx, '#proje=yok')).toBeNull();
    expect(findByHash(idx, '')).toBeNull();
  });
});
