// Conexão com o Netlify Database. As credenciais ficam só no servidor (variável criada pelo Netlify).
import pg from 'pg';
let pool;
export function getPool() {
  const connectionString = process.env.NETLIFY_DB_URL || process.env.NETLIFY_DATABASE_URL;
  if (!connectionString) { const e = new Error('Banco ainda não ativado'); e.code = 'DB_NOT_CONFIGURED'; throw e; }
  pool ||= new pg.Pool({ connectionString, max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000 });
  return pool;
}
