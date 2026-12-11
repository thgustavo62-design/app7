// Fechamento de vendas: o coletor único (GitHub Actions) precisa de mais de um horário e nenhum na hora cheia.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../scripts/coleta-extra/extension/core');

const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'fechamento-vendas.yml'), 'utf8');
const crons = [...yml.matchAll(/cron:\s*"([^"]+)"/g)].map(m => m[1]);

test('fechamento: três horários, nenhum no minuto zero', () => {
  assert.ok(crons.length >= 3, 'precisa de horários de reserva');
  crons.forEach(c => assert.notEqual(c.split(' ')[0], '0', 'hora cheia atrasa ou some no GitHub: ' + c));
});

test('fechamento: todo horário de reserva ainda fecha o mesmo dia de negócio', () => {
  // 22h de 10/12 em Brasília = 01h UTC de 11/12. Todas as rodadas até o fim da manhã devem pedir 10/12.
  crons.forEach(c => {
    const [min, hora] = c.split(' ').map(Number);
    const ms = Date.UTC(2026, 11, 11, hora, min);
    assert.equal(C.diaAgendado(ms), '2026-12-10', 'horário ' + c + ' fecharia outro dia');
  });
});
