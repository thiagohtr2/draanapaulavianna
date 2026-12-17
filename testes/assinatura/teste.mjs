// Teste da assinatura digital (núcleo usado pela /api/assinatura), com certificado de TESTE.
//   bash testes/assinatura/rodar.sh  [arquivo.pdf]
import { readFile, writeFile } from 'node:fs/promises';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { prepararPDF, atributosAssinados, montarCMS, embutir, pemParaDER, certsDoPEM } from '../../server/pdf-assinatura.mjs';
const [dir, entrada] = process.argv.slice(2);
let bytes;
if (entrada) bytes = new Uint8Array(await readFile(entrada));
else { const d = await PDFDocument.create(); const p = d.addPage(); p.drawText('Receita de teste', { x: 50, y: 700, font: await d.embedFont(StandardFonts.Helvetica), size: 20 }); bytes = await d.save(); }
const cert = certsDoPEM(await readFile(`${dir}/leaf.pem`, 'utf8'))[0], ca = certsDoPEM(await readFile(`${dir}/ca.pem`, 'utf8'))[0];
const chave = await crypto.subtle.importKey('pkcs8', pemParaDER(await readFile(`${dir}/leaf.pk8`, 'utf8')), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
const prep = await prepararPDF(bytes, { tipo: 'receita', crm: '12345', uf: 'BA', especialidade: 'Ginecologia e Reprodução', nome: 'Dra. Teste', local: 'Salvador/BA' });
const at = await atributosAssinados(prep.hash, cert);
const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', chave, at.der));
await writeFile(`${dir}/assinado.pdf`, embutir(prep, montarCMS(at.attrs, at.cert, [ca], sig)));
console.log('PDF assinado:', `${dir}/assinado.pdf`);
