// Copia para dist/ só o que o navegador usa (o código do servidor e os testes não são publicados).
import { cp, mkdir, rm, readFile, access } from 'node:fs/promises';

const ARQUIVOS = ['index.html', 'paciente.html', 'manifest.webmanifest', '_redirects', 'config.js', 'styles.css', 'app.js', 'data.js',
  'pdf.js', 'ciclo.js', 'portal.js', 'modelos-base.js', 'cid-demo.js', 'assets.js'];
const PASTAS = ['assets', 'vendor', 'emails'];   // emails/: modelos dos e-mails do Netlify Identity

await rm('dist', { recursive: true, force: true });
await mkdir('dist');
for (const f of ARQUIVOS) await cp(f, `dist/${f}`);
for (const d of PASTAS) await cp(d, `dist/${d}`, { recursive: true });

// confere se tudo o que as páginas carregam foi copiado
for (const pagina of ['index.html', 'paciente.html']) {
  const html = await readFile(`dist/${pagina}`, 'utf8');
  for (const [, ref] of html.matchAll(/(?:src|href)="([^"#:?]+)"/g)) {
    if (ref.startsWith('/') && ref.length === 1) continue;
    await access(`dist/${ref.replace(/^\//, '')}`).catch(() => { throw new Error(`${pagina} usa ${ref}, que não foi copiado para dist/`); });
  }
}
console.log('dist/ pronto');
