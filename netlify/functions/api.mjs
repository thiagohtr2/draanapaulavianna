import { getStore } from '@netlify/blobs';
import { getPool } from '../../server/database.mjs';
import { criarAPI } from '../../server/api.mjs';
import { criarIdentidade } from '../../server/identidade.mjs';

export default criarAPI({
  identidade: (req, context) => criarIdentidade({ req, cookies: context.cookies, site: context.site?.url }),
  pool: getPool,
  store: () => getStore({ name: 'documentos', consistency: 'strong' })
});
export const config = { path: '/api/*' };
