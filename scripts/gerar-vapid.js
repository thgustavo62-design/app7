'use strict';
/* Gera o par de chaves do aviso no celular (Web Push, VAPID). Rode no seu computador:  node scripts/gerar-vapid.js
   Cadastre as duas linhas na Vercel (Settings > Environment Variables, Production; a privada como Sensitive) e publique de novo.
   Nunca coloque a chave privada no Git, no chat nem em arquivo do projeto: esta saída existe só para você copiar. */
const { generateVAPIDKeys } = require('web-push');
const k = generateVAPIDKeys();
console.log('VAPID_PUBLIC_KEY=' + k.publicKey);
console.log('VAPID_PRIVATE_KEY=' + k.privateKey);
console.log('\n(opcional) VAPID_SUBJECT=mailto:seu-email@exemplo.com  — se não definir, o servidor usa o endereço do site.');
