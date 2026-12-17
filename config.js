/* =====================================================================
   Configuração do app
     SERVIDOR: true → dados no banco do Netlify, pelas funções /api (login
                      pelo Netlify Identity, PDFs no Netlify Blobs).
   Sem SERVIDOR, o app abre em MODO DEMONSTRAÇÃO (dados só neste navegador,
   sem login real) — não use dados reais de pacientes nesse modo.
   ===================================================================== */
window.APP_CONFIG = { SERVIDOR: true };
