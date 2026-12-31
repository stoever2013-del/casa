(function () {
  'use strict';
  var RELEVO = 'https://ntfy.sh';
  var BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  var LS_LLAVE = 'super-llave-v1', LS_ESTADO = 'super-estado-v1', LS_BORRADOR = 'super-borrador-v1', LS_GUIA = 'super-guia-v1';
  var CATS = ['Res', 'Pollo', 'Cerdo', 'Pescado', 'Sin carne'];
  var S = { d: null, v: null, ts: 0, desfase: 0, es: null, espera: {}, sel: [], doble: null, tocado: false, enviando: false, fin: false, leido: false };
  var MQ = {};
  function $(i) { return document.getElementById(i); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function leer(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function poner(k, v) { try { localStorage.setItem(k, v); } catch (e) { return; } }
  function quitar(k) { try { localStorage.removeItem(k); } catch (e) { return; } }
  function ahora() { return Date.now() + S.desfase; }
  function avisar(t, mal) {
    var a = $('aviso'); a.textContent = t; a.className = mal ? 'mal' : '';
    clearTimeout(avisar.t); avisar.t = setTimeout(function () { a.className = 'oculto'; }, mal ? 6500 : 4000);
  }
  function mensaje(t, p) { $('cab').innerHTML = '<h1>Súper de la casa</h1>'; $('barra').className = 'oculto'; $('cuerpo').innerHTML = '<div class="centro"><h2>' + esc(t) + '</h2><p>' + esc(p) + '</p></div>'; }
  function revocar() { S.fin = true; [LS_LLAVE, LS_ESTADO, LS_BORRADOR].forEach(quitar); if (S.es) S.es.close(); mensaje('Este enlace ya no sirve', 'Pídele uno nuevo a Aster.'); }

  function tomarLlave() {
    var m = /(?:^#|&)k=([A-Za-z0-9_-]{43})(?:&|$)/.exec(location.hash || '');
    if (m && CasaCripto.llaveValida(m[1])) {
      if (leer(LS_LLAVE) !== m[1]) { quitar(LS_ESTADO); quitar(LS_BORRADOR); poner(LS_LLAVE, m[1]); }
      return m[1];
    }
    var g = leer(LS_LLAVE); return g && CasaCripto.llaveValida(g) ? g : null;
  }

  function usar(o) {
    S.ts = o.ts; S.v = o.vista;
    var b = null; try { b = JSON.parse(leer(LS_BORRADOR) || 'null'); } catch (e) { b = null; }
    if (!S.tocado && b && b.id === S.v.id) { S.sel = b.sel; S.doble = b.doble; S.tocado = true; }
    if (!S.tocado) { S.sel = (S.v.mio || []).slice(); S.doble = S.v.doble || null; }
    var hay = S.v.recetas.map(function (r) { return r[0]; });
    S.sel = S.sel.filter(function (x) { return hay.indexOf(x) !== -1; });
    if (S.sel.indexOf(S.doble) === -1) S.doble = null;
  }
  var cola = Promise.resolve();
  function recibir(m) { cola = cola.then(function () { return aplicar(m); }).catch(function () { return null; }); return cola; }
  async function aplicar(m) {
    if (!m || S.fin) return;
    if (m.event === 'open' && m.time) { S.desfase = m.time * 1000 - Date.now(); return; }
    if (m.event !== 'message' || typeof m.message !== 'string') return;
    if (m.topic === S.d.temas.estado) {
      var o; try { o = await CasaCripto.abrir(S.d, 'estado', m.message); } catch (e) { return; }
      if (o.tipo === 'revocado') { revocar(); return; }
      if (o.tipo !== 'estado' || !o.vista || !(o.ts >= S.ts)) return;
      if (S.v && S.v.id !== o.vista.id) { S.tocado = false; S.sel = []; S.doble = null; }
      usar(o); poner(LS_ESTADO, m.message); pintar();
    } else if (m.topic === S.d.temas.respuesta) {
      var r; try { r = await CasaCripto.abrir(S.d, 'respuesta', m.message); } catch (e) { return; }
      var f = S.espera[r.nonce]; if (f) { delete S.espera[r.nonce]; f(r); }
    }
  }
  async function sondear(tema, desde) {
    var r = await fetch(RELEVO + '/' + tema + '/json?poll=1&since=' + desde, { cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (!r.ok) throw new Error('relevo');
    var l = (await r.text()).split('\n');
    for (var i = 0; i < l.length; i++) { if (l[i].trim()) { try { await recibir(JSON.parse(l[i])); } catch (e) { continue; } } }
  }
  async function refrescar() {
    try { await sondear(S.d.temas.estado, '12h'); S.leido = true; } catch (e) { S.leido = false; }
    if (!S.v && !S.fin) mensaje(S.leido ? 'Todavía no hay votación' : 'Sin conexión', S.leido ? 'Deja esto abierto un momento, aparece sola.' : 'Revisa tu internet. Se actualiza sola.');
  }
  function conectar() {
    if (S.fin || (S.es && S.es.readyState !== 2)) return;
    var es = S.es = new EventSource(RELEVO + '/' + S.d.temas.estado + ',' + S.d.temas.respuesta + '/sse');
    es.onmessage = function (e) { try { recibir(JSON.parse(e.data)); } catch (x) { return; } };
  }
  function mqtt(u) {
    var m = MQ[u];
    if (m && m.c && m.c.listo) return Promise.resolve(m.c);
    if (m && m.p) return m.p;
    var c = new CasaMqtt.Cliente({ url: u, idCliente: 'c' + CasaCripto.nonce().replace(/[^A-Za-z0-9]/g, '').slice(0, 20), mantener: 50, tiempo: 8000 });
    var p = c.conectar().then(function () { MQ[u] = { c: c }; return c; }, function (e) { MQ[u] = null; throw e; });
    MQ[u] = { p: p }; return p;
  }
  function publicar(tema, cuerpo) {
    return new Promise(function (listo) {
      var faltan = BROKERS.length, bien = false;
      BROKERS.forEach(function (u) {
        mqtt(u).then(function (c) { c.publicar(tema, cuerpo); bien = true; listo(true); }).catch(function () { return null; })
          .then(function () { faltan--; if (!faltan && !bien) listo(false); });
      });
    });
  }
  async function enviar(datos) {
    var n = CasaCripto.nonce(), falla = { ok: false, texto: 'No se pudo mandar. Revisa tu internet e intenta otra vez.' };
    var cuerpo = await CasaCripto.sellar(S.d, 'pedir', { nonce: n, ts: Math.round(ahora()), accion: 'votar', datos: datos });
    var espera = new Promise(function (l) { S.espera[n] = l; setTimeout(function () { if (S.espera[n]) { delete S.espera[n]; l(falla); } }, 30000); });
    if (!(await publicar(S.d.temas.pedir, cuerpo))) { delete S.espera[n]; return falla; }
    var t = setInterval(function () { if (S.espera[n]) sondear(S.d.temas.respuesta, '2m').catch(function () { return null; }); }, 4000);
    try { return await espera; } finally { clearInterval(t); }
  }

  var CORAZON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 5.8C18.4 3 14 3.4 12 6.3 10 3.4 5.6 3 3.2 5.8.7 8.5 2 12 4.1 14.2L12 21l7.9-6.8C22 12 23.3 8.5 20.8 5.8Z"/></svg>';
  function yt(id) { var m = /^yt-([A-Za-z0-9_-]{11})$/.exec(id); return m ? m[1] : null; }
  function video(id) { var y = yt(id), g = /^yt-ig-([A-Za-z0-9_-]+)$/.exec(id); return y ? 'https://www.youtube.com/watch?v=' + y : g ? 'https://www.instagram.com/reel/' + g[1] + '/' : null; }
  function foto(r) { var y = yt(r[0]), u = y ? 'https://i.ytimg.com/vi/' + y + '/mqdefault.jpg' : (window.CASA_REELS || {})[r[5]]; return u ? '<img src="' + esc(u) + '" alt="" loading="lazy">' : ''; }
  function tiempo(m) { if (!m) return ''; return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); }
  function falta() {
    var m = Math.max(0, Math.round((Date.parse(S.v.cierra) - ahora()) / 60000));
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h';
  }
  function igual() { return S.sel.slice().sort().join() === (S.v.mio || []).slice().sort().join() && (S.doble || null) === (S.v.doble || null); }
  function pintar() {
    var v = S.v; if (!v || S.fin) return;
    if (v.estado !== 'abierta' || Date.parse(v.cierra) <= ahora()) {
      $('barra').className = 'oculto';
      $('cab').innerHTML = '<h1>Votación cerrada</h1><p>' + (v.ganan && v.ganan.length ? 'Esto se va a cocinar' : 'En un momento sale el resultado') + '</p>';
      $('cuerpo').innerHTML = '<ul class="lista">' + (v.ganan || []).map(function (id) {
        var r = v.recetas.filter(function (x) { return x[0] === id; })[0]; return r ? '<li>' + foto(r) + '<span>' + esc(r[1]) + '</span></li>' : '';
      }).join('') + '</ul>';
      return;
    }
    $('cab').innerHTML = '<h1>Hola, ' + esc(v.nombre) + '</h1><p>Elige hasta 5 platillos. De ahí sale el súper. Cierra en ' + falta() + '.</p>';
    var ios = /iPhone|iPad|iPod/.test(navigator.userAgent), dentro = navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
    var h = '';
    if (v.listo && igual()) h += '<p class="nota bien">Tu voto ya quedó. Puedes cambiarlo hasta que cierre.</p>';
    if (ios && !dentro && !leer(LS_GUIA)) h += '<div class="nota guardar"><span>Para tenerla como app: Compartir y luego Agregar a inicio</span><button type="button" data-a="guia">Ok</button></div>';
    h += '<div class="rejilla">' + v.recetas.map(function (r) {
      var id = r[0], si = S.sel.indexOf(id) !== -1, u = video(id), dentroFoto = foto(r) + (u ? '<span class="ver"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1 0l9 5-9 5z"/></svg>Video</span>' : '');
      return '<article class="plato' + (si ? ' si' : '') + '">'
        + (u ? '<a class="foto" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer" aria-label="Ver video de ' + esc(r[1]) + '">' + dentroFoto + '</a>' : '<div class="foto">' + dentroFoto + '</div>')
        + '<div class="txt"><b>' + esc(r[1]) + '</b><small>' + esc(CATS[r[2]] || '') + (r[3] ? ', ' + tiempo(r[3]) : '') + (r[4] ? '<br>También la quiere ' + esc(r[4]) : '') + '</small></div>'
        + '<div class="votos"><button type="button" class="cora" data-a="cora" data-id="' + esc(id) + '" aria-pressed="' + si + '" aria-label="Votar por ' + esc(r[1]) + '">' + CORAZON + (si ? 'Elegido' : 'Votar') + '</button>'
        + (si ? '<button type="button" class="doble' + (S.doble === id ? ' on' : '') + '" data-a="doble" data-id="' + esc(id) + '" aria-pressed="' + (S.doble === id) + '" aria-label="Que valga doble">×2</button>' : '') + '</div></article>';
    }).join('') + '</div>';
    $('cuerpo').innerHTML = h;
    pintarBarra();
  }
  function pintarBarra() {
    var ya = S.v.listo && igual(), b = $('barra'); b.className = '';
    b.innerHTML = '<span>' + S.sel.length + ' de 5<small>elegidos</small></span><button type="button" class="principal" data-a="mandar"' + (!S.sel.length || ya || S.enviando ? ' disabled' : '') + '>' + (S.enviando ? 'Mandando…' : ya ? 'Voto mandado' : 'Mandar mi voto') + '</button>';
  }
  function cambio() { S.tocado = true; poner(LS_BORRADOR, JSON.stringify({ id: S.v.id, sel: S.sel, doble: S.doble })); pintar(); }
  document.addEventListener('click', async function (ev) {
    var b = ev.target.closest ? ev.target.closest('[data-a]') : null; if (!b || !S.v || S.enviando) return;
    var a = b.getAttribute('data-a'), id = b.getAttribute('data-id');
    if (a === 'guia') { poner(LS_GUIA, '1'); pintar(); }
    else if (a === 'cora') {
      var i = S.sel.indexOf(id);
      if (i !== -1) { S.sel.splice(i, 1); if (S.doble === id) S.doble = null; }
      else if (S.sel.length >= 5) { avisar('Ya elegiste 5. Quita uno para cambiarlo.', true); return; }
      else S.sel.push(id);
      cambio();
    } else if (a === 'doble') { S.doble = S.doble === id ? null : id; if (S.doble) avisar('Este vale doble'); cambio(); }
    else if (a === 'mandar') {
      S.enviando = true; pintarBarra();
      var r = await enviar({ recetas: S.sel.slice(), fuerte: S.doble });
      S.enviando = false;
      if (r.ok) { S.v.mio = S.sel.slice(); S.v.doble = S.doble; S.v.listo = true; S.tocado = false; quitar(LS_BORRADOR); avisar('Listo, tu voto quedó guardado'); window.scrollTo({ top: 0, behavior: 'smooth' }); }
      else avisar(r.texto || 'No se pudo guardar. Intenta otra vez.', true);
      pintar();
    }
  });
  async function iniciar() {
    if (!window.CasaCripto || !window.crypto || !crypto.subtle) { mensaje('Este navegador no puede abrirla', 'Ábrela en Safari o en Chrome.'); return; }
    var k = tomarLlave();
    if (!k) { mensaje('Abre tu enlace', 'Toca el enlace que te mandó Aster por WhatsApp.'); return; }
    S.d = await CasaCripto.derivar(k);
    var g = leer(LS_ESTADO);
    if (g) { try { usar(await CasaCripto.abrir(S.d, 'estado', g)); pintar(); } catch (e) { quitar(LS_ESTADO); } }
    conectar();
    BROKERS.forEach(function (u) { mqtt(u).catch(function () { return null; }); });
    await refrescar();
    setInterval(function () { if (document.hidden || S.fin) return; conectar(); if (!S.v) refrescar(); }, 20000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && !S.fin) { conectar(); refrescar(); } });
    window.addEventListener('online', function () { conectar(); refrescar(); });
  }
  iniciar();
})();
