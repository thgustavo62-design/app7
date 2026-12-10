// Serviços e ajudantes da tela de Configurações (sem navegador).
const test = require('node:test');
const assert = require('node:assert/strict');
require('../public/assets/js/services.js');
require('../public/assets/js/settings.js');
const SV = globalThis.N7Services, ST = globalThis.N7Settings;

test('serviços: lista ordenada e válida a partir do texto da planilha', () => {
  assert.deepEqual(SV.parse('varejo, redes;xyz trafego'), ['redes', 'trafego', 'varejo']);
  assert.deepEqual(SV.parse(''), []);
  const c = { services: ['trafego', 'criativos'] };
  assert.ok(SV.has(c, 'trafego') && !SV.has(c, 'redes')); assert.equal(SV.label(c), 'Tráfego + Criativos');
  assert.equal(SV.label({ services: [] }), 'sem serviço');
  assert.equal(SV.COLORS.length, 8);
});
test('configurações: endereço e chave da empresa nova', () => {
  assert.equal(ST._slug('Padaria Bom Pão & Cia!'), 'padaria-bom-pao-cia');
  assert.equal(ST._newKey('Padaria Bom Pão', ['M', 'F']), 'PBP');
  assert.equal(ST._newKey('Padaria Bom Pão', ['PBP']), 'PBP2');
  assert.equal(ST._newKey('Casa da Maria', []), 'CM');          /* "da" não entra na sigla */
  assert.match(ST._newKey('7 Mares', []), /^[A-Z][A-Z0-9]{0,3}$/, 'sempre começa por letra');
  assert.ok(ST._newKey('Minas Farma Aliança', ['MFA', 'MFA2']).length <= 4);
});

test('fontes de dados: o painel da coleta diz o que chegou, a idade, os dias fechados e se a venda casa com o estoque', () => {
  const L = ST._coletaLinhas, agora = Date.now(), h = n => new Date(agora - n * 3600000).toISOString();
  assert.match(L(null).estoque.txt, /não foi possível ler/); assert.equal(L({ disponivel: false }).estoque.st, 'p1'); assert.match(L({ disponivel: false }).venda.txt, /nenhum dia fechado/);
  const base = { disponivel: true, coletadoEm: h(3), linhas: 12345, desatualizada: false };
  const sem = L(Object.assign({}, base, { analise: { lojaReal: { ativo: false, usaLoja: false, dias: 0, motivo: 'sem-fechamentos' } } }));
  assert.match(sem.estoque.txt, /há 3 horas/); assert.match(sem.estoque.txt, /12\.345 produtos/); assert.equal(sem.estoque.st, 'st-pub'); assert.match(sem.venda.txt, /nenhum dia fechado/); assert.equal(sem.casamento, null);
  const ok = L(Object.assign({}, base, { analise: { lojaReal: { dias: 10, desde: '2026-12-01', ate: '2026-12-10', confianca: 'media', ativo: true, usaLoja: true, casamento: { valorCasadoPct: 0.96, porCodigo: 3, porDescricao: 1, naoCasou: 1 } } } }));
  assert.match(ok.venda.txt, /10 dia\(s\) fechado\(s\), de 01\/12 a 10\/12 · confiança media/); assert.equal(ok.venda.st, 'st-pub');
  assert.match(ok.casamento.txt, /96% do valor vendido casou com o estoque \(3 por código, 1 por descrição, 1 sem par\)/); assert.match(ok.casamento.leitura, /já são os desta loja/); assert.equal(ok.casamento.st, 'st-pub');
  const baixo = L(Object.assign({}, base, { desatualizada: true, coletadoEm: h(60), analise: { lojaReal: { dias: 10, desde: '2026-12-01', ate: '2026-12-10', confianca: 'media', ativo: false, usaLoja: false, casamento: { valorCasadoPct: 0.3, porCodigo: 0, porDescricao: 1, naoCasou: 9 } } } }));
  assert.match(baixo.estoque.txt, /há 3 dias/); assert.match(baixo.estoque.txt, /mais velha que 36 horas/); assert.equal(baixo.estoque.st, 'p1'); assert.match(baixo.casamento.leitura, /abaixo de 60%/); assert.equal(baixo.casamento.st, 'p1');
  const curto = L(Object.assign({}, base, { analise: { lojaReal: { dias: 3, desde: '2026-12-08', ate: '2026-12-10', confianca: 'baixa', ativo: true, usaLoja: false, casamento: { valorCasadoPct: 0.9, porCodigo: 4, porDescricao: 0, naoCasou: 0 } } } }));
  assert.match(curto.casamento.leitura, /faltam dias/); assert.equal(curto.venda.st, 'p1');
});
