// Gera a migração com a CID-10 a partir de supabase/dados/cid10.tsv (dados públicos do DATASUS).
// Uso: node scripts/gerar-cid10.mjs  (só uma vez; a migração gerada não deve ser editada depois de aplicada)
import { readFile, writeFile } from 'node:fs/promises';
const tsv = await readFile(new URL('../supabase/dados/cid10.tsv', import.meta.url), 'utf8');
const q = s => s === '' ? 'null' : `'${s.replace(/'/g, "''")}'`;
const linhas = tsv.split('\n').filter(l => l && !l.startsWith('codigo')).map(l => l.split('\t'));
let sql = '-- CID-10 (DATASUS): 14.496 códigos, gerado por scripts/gerar-cid10.mjs a partir de supabase/dados/cid10.tsv\n';
for (let i = 0; i < linhas.length; i += 1000) {
  sql += 'insert into public.cid10 (codigo, descricao, nivel, capitulo, restr_sexo, busca) values\n';
  sql += linhas.slice(i, i + 1000).map(([c, d, n, cap, s, b]) => `(${q(c)},${q(d)},${q(n)},${cap === '' ? 'null' : Number(cap)},${q(s)},${q(b)})`).join(',\n');
  sql += ';\n';
}
await writeFile(new URL('../netlify/database/migrations/202612170002_cid10.sql', import.meta.url), sql);
console.log(linhas.length, 'códigos');
