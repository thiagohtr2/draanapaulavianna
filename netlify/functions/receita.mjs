import { getPool } from '../../server/database.mjs';
import { criarReceita } from '../../server/receita.mjs';

export default criarReceita({ pool: getPool });
export const config = { path: '/receita/*' };
