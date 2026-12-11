// Tela Configurações > Notificações (funções puras) e o trecho de aviso do service worker.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
require('../public/assets/js/notificacoes.js');
const N = globalThis.N7Notificacoes;

test('chave pública do servidor (base64url) vira os bytes que o navegador pede', () => {
  const { generateVAPIDKeys } = require('web-push'), k = generateVAPIDKeys(), bytes = N.urlBase64ToUint8Array(k.publicKey);
  assert.equal(bytes.length, 65); assert.equal(bytes[0], 4, 'ponto não comprimido P-256');
  assert.deepEqual([...N.urlBase64ToUint8Array('AQID')], [1, 2, 3]); assert.deepEqual([...N.urlBase64ToUint8Array('-_8')], [251, 255]);
});
test('suporte: celular que recebe, iPhone sem o app instalado e navegador sem aviso, com o motivo certo', () => {
  const win = { PushManager: {}, Notification: {} }, ok = N.suporte({ userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130', serviceWorker: {} }, win, false);
  assert.deepEqual([ok.ok, ok.motivo], [true, '']);
  const iphone = N.suporte({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604', serviceWorker: {} }, {}, false);
  assert.equal(iphone.ok, false); assert.equal(iphone.ios, true); assert.match(iphone.motivo, /Adicionar à Tela de Início/);
  const ipad = N.suporte({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari', maxTouchPoints: 5, serviceWorker: {} }, {}, false); assert.equal(ipad.ios, true, 'iPad que se apresenta como Mac');
  const velho = N.suporte({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Firefox/90' }, {}, false); assert.equal(velho.ok, false); assert.match(velho.motivo, /Chrome/);
});
test('resumo da tela: o que a pessoa lê no topo, na ordem do que impede', () => {
  const r = o => N.resumo({ configurado: true, suportado: true, permissao: 'default', esteAparelho: false, ...o });
  assert.match(r({ configurado: false }).texto, /Falta configurar as chaves/); assert.match(r({ suportado: false }).texto, /não recebe avisos/);
  assert.match(r({ permissao: 'denied' }).texto, /Bloqueado/); assert.equal(r({ permissao: 'denied' }).tom, 'p0');
  assert.deepEqual(r({ esteAparelho: true }), { tom: 'st-pub', texto: 'Ligado neste aparelho' }); assert.equal(r({}).texto, 'Desligado neste aparelho');
});
test('nome do aparelho a partir do navegador', () => {
  assert.equal(N.nomeDoAparelho('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604'), 'iPhone · Safari');
  assert.equal(N.nomeDoAparelho('Mozilla/5.0 (Linux; Android 14) AppleWebKit Chrome/130 Safari/537'), 'Android · Chrome');
  assert.equal(N.nomeDoAparelho('Mozilla/5.0 (Windows NT 10.0) Chrome/130 Edg/130'), 'Windows · Edge'); assert.equal(N.nomeDoAparelho(''), 'Aparelho');
});
test('service worker: mostra o aviso, abre só o próprio site ao tocar e o arquivo da tela está no cache do app', () => {
  const sw = fs.readFileSync(path.join(__dirname, '../public/sw.js'), 'utf8');
  assert.match(sw, /addEventListener\('push'/); assert.match(sw, /showNotification\(/); assert.match(sw, /addEventListener\('notificationclick'/);
  assert.match(sw, /u\.origin === self\.location\.origin/, 'a notificação nunca leva a outro site');
  assert.ok(sw.includes("'/assets/js/notificacoes.js'")); assert.ok(fs.readFileSync(path.join(__dirname, '../public/app.html'), 'utf8').includes('assets/js/notificacoes.js'));
  assert.match(fs.readFileSync(path.join(__dirname, '../public/assets/js/app.js'), 'utf8'), /\["notificacoes", "Notificações"\]/, 'a subaba aparece no menu de Configurações');
});
