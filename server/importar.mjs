/* =====================================================================
   Cópia única dos dados do Supabase para o banco do Netlify.
   Só funciona enquanto as variáveis SUPABASE_URL e SUPABASE_SECRET_KEY
   existirem no Netlify (escopo Functions) — depois da migração, apague as
   duas e a rota deixa de existir. Os dados vão de servidor para servidor:
   a resposta traz só contagens, nunca dados de pacientes.
     POST /api/importar              → contas e tabelas (só com o banco ainda vazio)
     POST /api/importar?etapa=arquivos → PDFs do Storage para o Netlify Blobs (pode repetir)
   ===================================================================== */
import { fail } from './ops.mjs';

const TABELAS = ['perfis', 'clinicas', 'pacientes', 'paciente_clinicas', 'consultas', 'favoritos', 'modelos', 'documentos',
  'envios', 'valores', 'acompanhamentos', 'acompanhamento_sessoes'];

export async function importar({ tx, store, buscar, etapa }) {
  const base = String(process.env.SUPABASE_URL || '').replace(/\/$/, ''), chave = process.env.SUPABASE_SECRET_KEY || '';
  if (!base || !chave) fail(404, 'Operação indisponível.');
  // chave nova (sb_secret_...) vai só no apikey; a antiga (service_role, JWT) também no Authorization
  const cab = { apikey: chave, ...(chave.startsWith('eyJ') ? { Authorization: `Bearer ${chave}` } : {}) };
  const json = async (caminho, extra = {}) => {
    const r = await buscar(base + caminho, { headers: { ...cab, ...extra } });
    if (!r.ok) throw new Error(`Supabase ${caminho.split('?')[0]}: ${r.status}`);
    return r.json();
  };

  if (etapa === 'arquivos') {
    const docs = await tx(null, c => c.query(`select arquivo_path from public.documentos where arquivo_path is not null order by arquivo_path`));
    let copiados = 0, jaExistiam = 0; const falhas = [];
    for (const { arquivo_path: p } of docs.rows) {
      if (await store.getMetadata(p)) { jaExistiam++; continue; }
      const r = await buscar(`${base}/storage/v1/object/documentos/${p.split('/').map(encodeURIComponent).join('/')}`, { headers: cab });
      if (!r.ok) { falhas.push(r.status); continue; }
      await store.set(p, new Uint8Array(await r.arrayBuffer()), { metadata: { contentType: 'application/pdf' } });
      copiados++;
    }
    return { arquivos: docs.rows.length, copiados, ja_existiam: jaExistiam, falhas: falhas.length };
  }

  // lê tudo antes de abrir a transação
  const usuarios = (await json('/auth/v1/admin/users?per_page=1000')).users || [];
  const dados = {};
  for (const t of TABELAS) {
    dados[t] = [];
    for (let de = 0; ; de += 1000) {
      const pagina = await json(`/rest/v1/${t}?select=*`, { Range: `${de}-${de + 999}`, 'Range-Unit': 'items' });
      dados[t].push(...pagina);
      if (pagina.length < 1000) break;
    }
  }

  return tx(null, async c => {
    const n = (await c.query(`select (select count(*) from public.pacientes) + (select count(*) from public.clinicas) + (select count(*) from public.documentos) as n`)).rows[0].n;
    if (Number(n) > 0) fail(409, 'O banco do Netlify já tem dados de pacientes; a importação só roda com ele vazio.');
    for (const u of usuarios) {
      const email = String(u.email || '').toLowerCase();
      if (!email) continue;
      // conta vazia criada por um login antes da importação: dá lugar à do Supabase (a ligação com o Identity continua)
      const ex = (await c.query(`select id, identity_id from app.contas where email = $1`, [email])).rows[0];
      if (ex && ex.id === u.id) continue;
      if (ex) await c.query(`delete from app.contas where id = $1`, [ex.id]);
      await c.query(`insert into app.contas (id, email, identity_id, meta) values ($1, $2, $3, $4)`, [u.id, email, ex?.identity_id ?? null, JSON.stringify(u.user_metadata || {})]);
    }
    const contagem = { contas: usuarios.length }, ignoradas = new Set();
    for (const t of TABELAS) {
      const existem = (await c.query(`select column_name from information_schema.columns where table_schema = 'public' and table_name = $1`, [t])).rows.map(r => r.column_name);
      for (const row of dados[t]) {
        // só as colunas que vieram (as que faltam ficam com o padrão do banco)
        const cols = Object.keys(row).filter(k => existem.includes(k));
        Object.keys(row).filter(k => !existem.includes(k)).forEach(k => ignoradas.add(`${t}.${k}`));
        const lista = cols.map(k => `"${k}"`).join(', ');
        if (t === 'perfis') await c.query(`delete from public.perfis where id = $1`, [row.id]); // o gatilho da conta já criou um perfil vazio
        await c.query(`insert into public.${t} (${lista}) select ${lista} from jsonb_populate_record(null::public.${t}, $1::jsonb)`, [JSON.stringify(row)]);
      }
      contagem[t] = dados[t].length;
    }
    if (ignoradas.size) contagem.colunas_ignoradas = [...ignoradas];
    return contagem;
  });
}
