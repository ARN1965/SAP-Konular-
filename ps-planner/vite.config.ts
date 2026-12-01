import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { readFileSync } from 'node:fs';

// "dosya.xlsx?b64" -> dosyanın base64 metni (tek dosyalık çıktıya gömmek için)
function base64Import(): Plugin {
  return {
    name: 'base64-import',
    enforce: 'pre',
    load(id) {
      if (!id.endsWith('?b64')) return null;
      const file = id.slice(0, -4);
      return `export default ${JSON.stringify(readFileSync(file).toString('base64'))};`;
    },
    resolveId(source, importer) {
      if (!source.endsWith('?b64') || !importer) return null;
      const path = new URL(source.slice(0, -4), 'file:///' + importer.replace(/\\/g, '/')).pathname.replace(/^\/([A-Za-z]:)/, '$1');
      return decodeURIComponent(path) + '?b64';
    },
  };
}

// Tek dosyalık (index.html) çıktı: sunucu olmadan çift tıklayıp açılabilir.
export default defineConfig({
  base: './',
  plugins: [base64Import(), react(), viteSingleFile()],
  build: { target: 'es2020', assetsInlineLimit: 100000000 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
