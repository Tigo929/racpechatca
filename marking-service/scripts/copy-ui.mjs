// Копирует страницу станции упаковки в dist (fs.cpSync падает на путях OneDrive с кириллицей).
import { mkdirSync, readdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
mkdirSync('dist/ui', { recursive: true });
for (const f of readdirSync('src/ui')) copyFileSync(join('src/ui', f), join('dist/ui', f));
