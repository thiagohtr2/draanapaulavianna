# CID-10 (DATASUS)

`cid10.tsv` — 2.045 categorias e 12.451 subcategorias da CID-10 em português, convertidas para UTF-8
a partir dos arquivos oficiais do DATASUS (`CID-10-CAPITULOS.CSV`, `CID-10-CATEGORIAS.CSV`,
`CID-10-SUBCATEGORIAS.CSV`) por `gerar_cid10.py`.

Colunas: código (ex.: N76.0), descrição, nível (categoria/subcategoria), capítulo, restrição de sexo
e um campo de busca sem acentos.

A tabela `cid10` do banco vem da migração `netlify/database/migrations/202612170002_cid10.sql`, gerada a partir
deste arquivo por `node scripts/gerar-cid10.mjs`. Migração já aplicada não se edita: uma CID nova vira migração nova.
