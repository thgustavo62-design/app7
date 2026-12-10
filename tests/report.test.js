// Teste do deck semanal: monta o PowerPoint com dados reais do deck de 02–08/11 e confere estrutura e honestidade dos textos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), vm = require('vm'), path = require('path');

const root = path.join(__dirname, '..', 'public', 'assets');
const ctx = { console, setTimeout, clearTimeout, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, Promise, Buffer };
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'vendor', 'pptxgen.bundle.js'), 'utf8'), ctx);
globalThis.PptxGenJS = ctx.PptxGenJS;
require('../public/assets/js/analysis.js'); require('../public/assets/js/report.js');
const { WEEKS, GENS } = require('../lib/seed-weeks');
const A = globalThis.N7Analysis, R = globalThis.N7Report;
const analyze = (extra = {}) => A.analyze(Object.assign({ weeks: WEEKS, gens: GENS, tipo: 'semana', inicio: '2026-11-02' }, extra));
const texts = pres => JSON.stringify(pres.slides.map(s => s._slideObjects)).replace(/\\"/g, '"');

test('deck: sem Meta Ads são 7 slides; frase da capa usa os mesmos dias da semana, sem inventar período anterior', () => {
  const an = analyze(), pres = R.build(an);
  assert.equal(pres.slides.length, 7);
  const h = R.headline(an);
  assert.match(h, /Minas Farma vendeu R\$\s109\.842,42 \(\+18,4% nos mesmos dias da semana\)/); assert.match(h, /Farma e Farma vendeu R\$\s49\.311,51 \(\+5,5% nos mesmos dias da semana\)/);
  assert.doesNotMatch(h, /159\.153/, 'as duas farmácias nunca são somadas');
  const t = texts(pres);
  assert.doesNotMatch(t, /Total das lojas|159\.153/, 'o deck não traz total combinado');
  assert.match(t, /Promoção do período: Black Friday/);
  assert.match(t, /sem dado/, 'o que falta aparece como "sem dado"');
  assert.match(t, /Meta Ads/, 'Meta Ads aparece na lista do que não pôde ser respondido');
});
test('deck: com anúncio informado ganha o slide de mídia paga e a decisão digitada vai ao último slide', () => {
  const m = WEEKS.map(w => (w.inicio === '2026-11-02' && w.marca === 'M') ? Object.assign({}, w, { ads: { gasto: 90, alcance: 31000, impressoes: 60000, resultados: 0 } }) : w);
  const gens = [Object.assign({}, GENS[0], { decisao: 'Reduzir frequência na Minas Farma', rumo: 'nao', concorrencia: 'Inova com leite em oferta' })];
  const an = analyze({ weeks: m, gens }), pres = R.build(an);
  assert.equal(pres.slides.length, 8);
  const t = texts(pres);
  assert.match(t, /Saturação provável em Minas Farma/);
  assert.match(t, /Reduzir frequência na Minas Farma/); assert.match(t, /NÃO/); assert.match(t, /Inova com leite em oferta/);
  assert.ok(an.signals.some(s => s.canal === 'Meta Ads' && s.classe === 'CORRIGIR'));
});
test('deck mensal sem vendas por dia não cria slide dia a dia; arquivo sai sem pastas no zip', async () => {
  const mes = [{ tipo: 'mes', inicio: '2026-10-01', fim: '2026-10-31', marca: 'M', vendas: 400000, compras: 6000, dias: [null, null, null, null, null, null, null], c100n: null, c100rs: null, ig: { views: 500000, alcance: null, interacoes: 1000, cliques: 300, visitas: 2000, seguidores: 90 }, fb: { views: null, alcance: null, interacoes: null, cliques: null, visitas: null, seguidores: null }, ads: { gasto: null, alcance: null, impressoes: null, resultados: null }, janela: '', fonte: '', obs: '' }];
  const an = A.analyze({ weeks: mes, gens: [], tipo: 'mes', inicio: '2026-10-01' }), pres = R.build(an);
  assert.ok(pres.slides.length >= 5 && pres.slides.length <= 8);
  assert.ok(!/Dia a dia/.test(texts(pres)));
  assert.equal(R.fileName(an), 'Mensal_MinasFarma_FarmaEFarma_2026-10-01.pptx');
  const bytes = await R.pack(R.build(an), ctx.JSZip);
  const z = await ctx.JSZip.loadAsync(bytes);
  assert.equal(Object.values(z.files).filter(f => f.dir).length, 0);
  assert.ok(z.file('ppt/presentation.xml'));
});

test('deck: com campanha medida pela venda diária ganha o slide "Resultado das promoções"; o que não deu para medir é dito e a lacuna muda de texto', () => {
  const base = analyze(), semSlide = R.build(base).slides.length;
  const medida = { loja: 'Minas Farma', nome: 'Segunda do Bebê', tipo: 'Corta Preço', medido: true, dias: 1, un: 60, unBase: 20, lift: 2, receita: 1854, receitaBase: 700, margem: 654, margemBase: 300, margemIncremental: 354, classe: 'ESCALAR', confianca: 'MÉDIA', casados: 4, itensCampanha: 5 };
  const nao = { loja: 'Farma e Farma', nome: 'Limpeza', tipo: 'Limpeza', medido: false, dias: 0, casados: 0, itensCampanha: 3 };
  const pres = R.build(Object.assign({}, base, { promoRes: [medida, nao] })), t = texts(pres);
  assert.equal(pres.slides.length, semSlide + 1);
  assert.match(t, /Resultado das promoções/); assert.match(t, /Segunda do Bebê/); assert.match(t, /\+200%/); assert.match(t, /ESCALAR \(média\)/);
  assert.match(t, /Sem venda diária fechada suficiente para medir: Farma e Farma · Limpeza/); assert.match(t, /4 de 5 itens casaram com a venda/);
  assert.match(t, /só foram medidos nas campanhas com venda diária fechada/);
  const so = R.build(Object.assign({}, base, { promoRes: [nao] })), ts = texts(so);
  assert.match(ts, /Resultado das promoções/); assert.doesNotMatch(ts, /só foram medidos nas campanhas/, 'sem nenhuma campanha medida a lacuna continua a de antes');
  assert.equal(R.build(Object.assign({}, base, { promoRes: [] })).slides.length, semSlide, 'sem campanha na semana, nenhum slide novo');
});
