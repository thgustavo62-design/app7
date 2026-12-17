// Página pública /links: interações leves (reveal, filtros, visualizador, pedido no WhatsApp, compartilhar).
// Sem dependências; a página funciona sem este arquivo.
(function () {
  'use strict';
  var d = document, root = d.documentElement;
  root.classList.remove('nojs'); root.classList.add('js');
  var reduz = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var vibra = function () { try { if (navigator.vibrate) navigator.vibrate(8); } catch (e) {} };

  function toast(msg) {
    var t = d.querySelector('.toast'); if (!t) return;
    t.textContent = msg; t.classList.add('on');
    clearTimeout(toast.h); toast.h = setTimeout(function () { t.classList.remove('on'); }, 2200);
  }

  function iniciar() {
    // Aparecer ao rolar
    var rv = d.querySelectorAll('.rv');
    if ('IntersectionObserver' in window && !reduz) {
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
      }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
      rv.forEach(function (el, i) { el.style.transitionDelay = (el.classList.contains('case') ? (i % 5) * 70 : 0) + 'ms'; io.observe(el); });
    } else rv.forEach(function (el) { el.classList.add('in'); });

    // Brilho que segue o dedo/mouse
    d.querySelectorAll('.glow').forEach(function (el) {
      var s = d.createElement('span'); s.className = 'spot'; el.insertBefore(s, el.firstChild);
      el.addEventListener('pointermove', function (ev) {
        var r = el.getBoundingClientRect();
        el.style.setProperty('--mx', (ev.clientX - r.left) + 'px');
        el.style.setProperty('--my', (ev.clientY - r.top) + 'px');
      });
    });

    // Compartilhar e copiar número
    var sh = d.querySelector('[data-share]');
    if (sh) sh.addEventListener('click', function () {
      var dados = { title: 'Nova7 · Links', text: 'Conheça a Nova7: estratégia, marketing e produção audiovisual.', url: location.origin + '/links' };
      if (navigator.share) navigator.share(dados).catch(function () {});
      else copiar(dados.url, 'Link copiado');
    });
    var cp = d.querySelector('[data-copy]');
    if (cp) cp.addEventListener('click', function () { copiar(cp.getAttribute('data-copy'), 'Número copiado'); });
    function copiar(txt, ok) {
      vibra();
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { toast(ok); }, function () { toast(txt); });
      else toast(txt);
    }

    // Botão flutuante do WhatsApp depois do primeiro botão sair da tela
    var fab = d.querySelector('.fab'), cta = d.querySelector('.links .cta'), fim = d.querySelector('#pedido');
    if (fab && cta && 'IntersectionObserver' in window) {
      var vis = { cta: true, fim: false };
      var upd = function () { fab.classList.toggle('on', !vis.cta && !vis.fim); };
      new IntersectionObserver(function (es) { es.forEach(function (e) { vis[e.target === cta ? 'cta' : 'fim'] = e.isIntersecting; }); upd(); }).observe(cta);
      if (fim) new IntersectionObserver(function (es) { es.forEach(function (e) { vis.fim = e.isIntersecting; }); upd(); }).observe(fim);
    }

    // Monte seu pedido
    var mt = d.querySelector('.mt');
    if (mt) {
      var send = mt.querySelector('.send'), base = send.getAttribute('data-base').split('?text=')[0];
      var sel = mt.querySelector('.sel'), cnt = mt.querySelector('.cnt');
      var atual = function () {
        var v = [].slice.call(mt.querySelectorAll('input:checked')).map(function (i) { return i.value; });
        var msg = 'Olá! Vim pelos links da Nova7 e quero conversar sobre o marketing da minha empresa.';
        if (v.length) msg += '\nTenho interesse em: ' + v.join(', ') + '.';
        send.href = base + '?text=' + encodeURIComponent(msg);
        cnt.textContent = v.length;
        sel.textContent = v.length ? v.length + (v.length > 1 ? ' itens marcados' : ' item marcado') : 'Nada marcado ainda';
      };
      mt.addEventListener('change', function () { vibra(); atual(); });
      atual();
    }

    // Filtros do portfólio
    var grid = d.querySelector('#portfolio .grid'), flt = d.querySelectorAll('.flt button');
    flt.forEach(function (b) {
      b.addEventListener('click', function () {
        vibra();
        flt.forEach(function (x) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
        var f = b.getAttribute('data-f');
        grid.querySelectorAll('.ph[data-k]').forEach(function (p) {
          var mostra = f === 'all' || p.getAttribute('data-k') === f;
          p.classList.toggle('off', !mostra);
          if (mostra) { p.classList.remove('pop'); void p.offsetWidth; p.classList.add('pop'); }
        });
      });
    });

    // Visualizador em tela cheia
    var lb = d.querySelector('dialog.lb');
    if (lb && grid && typeof lb.showModal === 'function') {
      var img = lb.querySelector('img'), cap = lb.querySelector('figcaption'), num = lb.querySelector('.n'), idx = 0;
      var itens = function () { return [].slice.call(grid.querySelectorAll('.ph[data-k]:not(.off)')); };
      var mostrar = function (i, dir) {
        var l = itens(); if (!l.length) return;
        idx = (i + l.length) % l.length;
        var p = l[idx], im = p.querySelector('img');
        img.src = im.getAttribute('src'); img.alt = im.alt;
        cap.textContent = (p.querySelector('span') || {}).textContent || '';
        num.textContent = (idx + 1) + ' de ' + l.length + (p.getAttribute('data-k') === 'video' ? ' · vídeo' : ' · post');
        img.style.setProperty('--dx', (dir || 0) * 40 + 'px');
        img.classList.remove('sl'); void img.offsetWidth; img.classList.add('sl');
      };
      grid.addEventListener('click', function (ev) {
        var p = ev.target.closest('.ph[data-k]'); if (!p) return;
        ev.preventDefault(); vibra();
        mostrar(itens().indexOf(p), 0); lb.showModal();
      });
      lb.querySelector('.x').addEventListener('click', function () { lb.close(); });
      lb.querySelector('.pv').addEventListener('click', function () { mostrar(idx - 1, -1); });
      lb.querySelector('.nx').addEventListener('click', function () { mostrar(idx + 1, 1); });
      lb.addEventListener('click', function (ev) { if (ev.target === lb) lb.close(); });
      lb.addEventListener('keydown', function (ev) {
        if (ev.key === 'ArrowLeft') mostrar(idx - 1, -1);
        if (ev.key === 'ArrowRight') mostrar(idx + 1, 1);
      });
      var x0 = null;
      img.addEventListener('pointerdown', function (ev) { x0 = ev.clientX; });
      img.addEventListener('pointerup', function (ev) {
        if (x0 === null) return; var dx = ev.clientX - x0; x0 = null;
        if (Math.abs(dx) > 40) mostrar(idx + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
      });
    }

    // Pontinhos dos cases
    var tr = d.querySelector('.track'), dots = d.querySelector('.dots');
    if (tr && dots) {
      var cs = tr.querySelectorAll('.case');
      cs.forEach(function () { dots.appendChild(d.createElement('i')); });
      var marca = function () {
        var w = cs[0] ? cs[0].getBoundingClientRect().width + 10 : 1;
        var i = Math.min(cs.length - 1, Math.round(tr.scrollLeft / w));
        if (tr.scrollLeft + tr.clientWidth >= tr.scrollWidth - 4) i = cs.length - 1;
        dots.querySelectorAll('i').forEach(function (el, k) { el.classList.toggle('on', k === i); });
      };
      tr.addEventListener('scroll', function () { requestAnimationFrame(marca); }, { passive: true });
      marca();
    }
  }

  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
