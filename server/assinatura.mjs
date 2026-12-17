// Assinatura digital (ICP-Brasil, certificado em nuvem) de receita, atestado e solicitação de exames.
// Portado da antiga função assinar-documento do Supabase: mesma lógica, agora dentro da função /api do Netlify.
// A chave privada nunca sai da certificadora: o servidor envia só o hash.
//
// Ações (POST /api/assinatura, JSON { acao, ... }):
//   status · autorizar { provedor, cpf, duracao } · verificar { id } · assinar { pdf, tipo } · encerrar
//
// Variáveis de ambiente do Netlify (escopo Functions):
//   VIDAAS_CLIENT_ID, VIDAAS_CLIENT_SECRET — credenciais do aplicativo integrador, liberadas pela Valid
//   VIDAAS_URL (opcional)                  — padrão https://certificado.vidaas.com.br
//   ASSINATURA_TESTE_CHAVE / ASSINATURA_TESTE_CERT (opcional) — certificado de TESTE (PEM) para homologar
import { prepararPDF, atributosAssinados, montarCMS, embutir, pemParaDER, certsDoPEM, nomeDoCert, OID_DOC } from './pdf-assinatura.mjs';

const env = k => process.env[k] ?? '';
const b64 = u => Buffer.from(u).toString('base64');
const deB64 = s => new Uint8Array(Buffer.from(s, 'base64'));
const b64url = u => b64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha256 = async u => new Uint8Array(await crypto.subtle.digest('SHA-256', u));

/* VIDaaS (Valid) — certificado em nuvem gratuito do CFM. OAuth 2.0 com PKCE e autorização por
   notificação no app (redirect_uri push://). Conferir os caminhos quando as credenciais forem liberadas. */
const VIDAAS = () => env('VIDAAS_URL') || 'https://certificado.vidaas.com.br';
const vidaasConfigurado = () => !!(env('VIDAAS_CLIENT_ID') && env('VIDAAS_CLIENT_SECRET'));
async function vidaasJSON(r, etapa) {
  const t = await r.text(); let j = {}; try { j = t ? JSON.parse(t) : {}; } catch { /* resposta não-JSON */ }
  if (!r.ok) throw new Error(`VIDaaS (${etapa}): ${j.error_description || j.message || j.error || r.status}`);
  return j;
}
const vidaas = {
  async temCertificado(cpf) {
    const r = await fetch(`${VIDAAS()}/v0/oauth/user-discovery`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: env('VIDAAS_CLIENT_ID'), client_secret: env('VIDAAS_CLIENT_SECRET'), user_cpf_cnpj: 'CPF', val_cpf_cnpj: cpf }) });
    return (await vidaasJSON(r, 'consulta do certificado')).status === 'S';
  },
  async autorizar(cpf, duracao) {
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64url(await sha256(new TextEncoder().encode(verifier)));
    const q = new URLSearchParams({ client_id: env('VIDAAS_CLIENT_ID'), code_challenge: challenge, code_challenge_method: 'S256', response_type: 'code',
      scope: 'signature_session', login_hint: cpf, lifetime: String(duracao), redirect_uri: 'push://' });
    const j = await vidaasJSON(await fetch(`${VIDAAS()}/v0/oauth/authorize?${q}`), 'autorização');
    if (!j.code) throw new Error('VIDaaS não devolveu o código de autorização.');
    return { code: String(j.code), verifier };
  },
  async verificar(code, verifier) {
    const r = await fetch(`${VIDAAS()}/valid/api/v1/trusted-services/authentications?code=${encodeURIComponent(code)}`);
    if (r.status === 202 || r.status === 204 || r.status === 404) return null; // ainda não aprovado
    const j = await vidaasJSON(r, 'confirmação');
    if (!j.authorizationToken) return null;
    const t = await vidaasJSON(await fetch(`${VIDAAS()}/v0/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', client_id: env('VIDAAS_CLIENT_ID'), client_secret: env('VIDAAS_CLIENT_SECRET'),
        code: j.authorizationToken, redirect_uri: 'push://', code_verifier: verifier }) }), 'token');
    return { token: t.access_token, expira: Number(t.expires_in) || 3600 };
  },
  async certificado(token) {
    const j = await vidaasJSON(await fetch(`${VIDAAS()}/v0/oauth/certificate-discovery`, { headers: { Authorization: `Bearer ${token}` } }), 'certificado');
    const c = (j.certificates || [])[0];
    if (!c) throw new Error('Nenhum certificado encontrado na conta VIDaaS.');
    const pem = String(c.certificate || '');
    const ders = pem.includes('BEGIN') ? certsDoPEM(pem) : [deB64(pem.replace(/\s+/g, ''))];
    return { alias: c.alias, der: ders[0], cadeia: ders.slice(1) };
  },
  async assinarHash(token, alias, hash, formato) {
    const j = await vidaasJSON(await fetch(`${VIDAAS()}/v0/oauth/signature`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hashes: [{ id: '1', alias: alias || 'documento.pdf', hash: b64(hash), hash_algorithm: '2.16.840.1.101.3.4.2.1', signature_format: formato }] }) }), 'assinatura');
    const s = (j.signatures || [])[0];
    if (!s || !s.raw_signature) throw new Error('VIDaaS não devolveu a assinatura.');
    return deB64(s.raw_signature);
  }
};
const testeConfigurado = () => !!(env('ASSINATURA_TESTE_CHAVE') && env('ASSINATURA_TESTE_CERT'));

const um = async (c, sql, p) => (await c.query(sql, p)).rows[0] ?? null;

/* Devolve [status, corpo]. c = cliente do banco numa transação com app.user_id = a médica. */
export async function assinatura(c, corpo) {
  const sessaoAtiva = () => um(c, `select * from public.assinatura_sessoes where owner_id = app.uid() and estado = 'ativa' and expira_em > now()
    order by criado_em desc limit 1`);
  try {
    switch (corpo.acao) {
      case 'status': {
        const s = await sessaoAtiva();
        return [200, { provedores: { vidaas: vidaasConfigurado(), teste: testeConfigurado() }, sessao: s ? { provedor: s.provedor, expira_em: s.expira_em } : null }];
      }
      case 'autorizar': {
        const provedor = String(corpo.provedor || 'vidaas');
        const cpf = String(corpo.cpf || '').replace(/\D/g, '');
        const duracao = Math.min(Math.max(Number(corpo.duracao) || 43200, 600), 604800);
        await c.query(`delete from public.assinatura_sessoes where owner_id = app.uid()`);
        if (provedor === 'teste') {
          if (!testeConfigurado()) return [503, { erro: 'O certificado de teste não está configurado no servidor.' }];
          const s = await um(c, `insert into public.assinatura_sessoes (owner_id, provedor, estado, expira_em) values (app.uid(), 'teste', 'ativa', now() + make_interval(secs => $1)) returning id`, [duracao]);
          return [200, { id: s.id, ativa: true }];
        }
        if (provedor !== 'vidaas') return [400, { erro: 'Provedor desconhecido.' }];
        if (!vidaasConfigurado()) return [503, { erro: 'A integração com o VIDaaS ainda não foi liberada: faltam as credenciais da Valid (VIDAAS_CLIENT_ID e VIDAAS_CLIENT_SECRET).' }];
        if (cpf.length !== 11) return [400, { erro: 'Informe o seu CPF (11 dígitos) no Perfil para localizar o certificado.' }];
        if (!(await vidaas.temCertificado(cpf))) return [404, { erro: 'Não há certificado VIDaaS ativo para este CPF. Emita o certificado gratuito do CFM no CRM Virtual.' }];
        const a = await vidaas.autorizar(cpf, duracao);
        const s = await um(c, `insert into public.assinatura_sessoes (owner_id, provedor, estado, code, code_verifier, duracao, expira_em)
          values (app.uid(), 'vidaas', 'pendente', $1, $2, $3, now() + interval '5 minutes') returning id`, [a.code, a.verifier, duracao]);
        return [200, { id: s.id, pendente: true }];
      }
      case 'verificar': {
        if (typeof corpo.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(corpo.id)) return [404, { erro: 'Pedido de autorização não encontrado. Tente de novo.' }];
        const s = await um(c, `select * from public.assinatura_sessoes where id = $1 and owner_id = app.uid()`, [corpo.id]);
        if (!s) return [404, { erro: 'Pedido de autorização não encontrado. Tente de novo.' }];
        if (s.estado === 'ativa') return [200, { ativa: true }];
        if (new Date(s.expira_em) < new Date()) return [410, { erro: 'O pedido expirou sem aprovação. Tente de novo.' }];
        const t = await vidaas.verificar(s.code, s.code_verifier);
        if (!t) return [200, { pendente: true }];
        await c.query(`update public.assinatura_sessoes set estado = 'ativa', access_token = $1, code = null, code_verifier = null,
          expira_em = now() + make_interval(secs => $2) where id = $3`, [t.token, Math.min(t.expira, s.duracao || t.expira), s.id]);
        return [200, { ativa: true }];
      }
      case 'encerrar': {
        await c.query(`delete from public.assinatura_sessoes where owner_id = app.uid()`);
        return [200, { ok: true }];
      }
      case 'assinar': {
        const tipo = String(corpo.tipo);
        if (!Object.hasOwn(OID_DOC, tipo)) return [400, { erro: 'Só receitas, atestados e solicitações de exames são assinados digitalmente.' }];
        const s = await sessaoAtiva();
        if (!s) return [428, { erro: 'Autorize a assinatura no app do certificado.', precisaAutorizar: true }];
        const pdf = deB64(String(corpo.pdf || ''));
        if (pdf.length < 100 || pdf.length > 4_000_000) return [400, { erro: 'PDF inválido.' }];
        const perfil = await um(c, `select tratamento, nome, crm, crm_uf, especialidade, cidade from public.perfis where id = app.uid()`);
        if (!perfil?.crm) return [400, { erro: 'Preencha o CRM no Perfil antes de assinar.' }];
        const nomeMed = [perfil.tratamento, perfil.nome].filter(Boolean).join(' ');
        const prep = await prepararPDF(pdf, { tipo, crm: perfil.crm, uf: perfil.crm_uf || 'BA', especialidade: perfil.especialidade, nome: nomeMed, local: perfil.cidade || 'Brasil' });
        let cms, certDER;
        if (s.provedor === 'teste') {
          const certs = certsDoPEM(env('ASSINATURA_TESTE_CERT'));
          certDER = certs[0];
          const chave = await crypto.subtle.importKey('pkcs8', pemParaDER(env('ASSINATURA_TESTE_CHAVE')), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
          const at = await atributosAssinados(prep.hash, certDER);
          cms = montarCMS(at.attrs, at.cert, certs.slice(1), new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', chave, at.der)));
        } else {
          let cert = null;
          try { cert = await vidaas.certificado(s.access_token); } catch (e) { console.warn('certificate-discovery falhou; usando CMS do provedor', e); }
          if (cert) {
            certDER = cert.der;
            const at = await atributosAssinados(prep.hash, certDER);
            cms = montarCMS(at.attrs, at.cert, cert.cadeia, await vidaas.assinarHash(s.access_token, cert.alias, at.hash, 'RAW'));
          } else {
            cms = await vidaas.assinarHash(s.access_token, '', prep.hash, 'CMS');
            certDER = new Uint8Array();
          }
        }
        const assinado = embutir(prep, cms);
        const titular = certDER.length ? nomeDoCert(certDER) : { nome: nomeMed, cpf: '' };
        return [200, { pdf: b64(assinado), assinante: titular, provedor: s.provedor, em: new Date().toISOString() }];
      }
      default: return [400, { erro: 'Ação desconhecida.' }];
    }
  } catch (e) {
    console.error('assinatura', e);
    return [502, { erro: e instanceof Error ? e.message : 'Falha ao assinar.' }];
  }
}
