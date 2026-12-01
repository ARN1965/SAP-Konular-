import { copyFileSync } from 'node:fs';

// Tek dosyalık derlemeyi kök klasöre kopyalar: kullanıcı Node kurmadan çift tıklayarak açar.
copyFileSync(new URL('../dist/index.html', import.meta.url), new URL('../PS-Planlayici.html', import.meta.url));
console.log('PS-Planlayici.html guncellendi');
