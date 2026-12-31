(function () {
  'use strict';
  var RELEVO = 'https://ntfy.sh';
  var BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  var LS_LLAVE = 'super-llave-v1', LS_ESTADO = 'super-estado-v1', LS_BORRADOR = 'super-borrador-v1', LS_GUIA = 'super-guia-v1', LS_BASICOS = 'super-basicos-v1', LS_PEDIDOS = 'super-pedidos-v1';
  var CATS = ['Res', 'Pollo', 'Cerdo', 'Pescado', 'Sin carne'];
  var S = { d: null, v: null, ts: 0, desfase: 0, es: null, espera: {}, sel: [], doble: null, tocado: false, enviando: false, fin: false, leido: false, tab: null, b: null, bts: 0, editar: false, p: [], pts: 0, r: null };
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
  function mensaje(t, p) { $('cab').innerHTML = '<h1>Súper de la casa</h1>'; $('barra').className = 'oculto'; $('nuevo').className = 'oculto'; $('antojo').className = 'oculto'; $('cuerpo').innerHTML = '<div class="centro"><h2>' + esc(t) + '</h2><p>' + esc(p) + '</p></div>'; }
  function revocar() { S.fin = true; [LS_LLAVE, LS_ESTADO, LS_BORRADOR, LS_BASICOS, LS_PEDIDOS].forEach(quitar); if (S.es) S.es.close(); $('pest').className = 'oculto'; mensaje('Este enlace ya no sirve', 'Pídele uno nuevo a Aster.'); }

  function tomarLlave() {
    var m = /(?:^#|&)k=([A-Za-z0-9_-]{43})(?:&|$)/.exec(location.hash || '');
    if (m && CasaCripto.llaveValida(m[1])) {
      if (leer(LS_LLAVE) !== m[1]) { quitar(LS_ESTADO); quitar(LS_BORRADOR); quitar(LS_BASICOS); quitar(LS_PEDIDOS); poner(LS_LLAVE, m[1]); }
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
      if (o.tipo === 'basicos') { if (Array.isArray(o.lista) && o.ts >= S.bts) { S.bts = o.ts; S.b = o.lista; poner(LS_BASICOS, m.message); pintar(); } return; }
      if (o.tipo === 'pedidos') { if (Array.isArray(o.lista) && o.ts >= S.pts) { S.pts = o.ts; S.p = o.lista; poner(LS_PEDIDOS, m.message); if (S.tab === 'receta') pintar(); } return; }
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
    if (!S.v && !S.b && !S.fin) mensaje(S.leido ? 'Todavía no hay votación' : 'Sin conexión', S.leido ? 'Deja esto abierto un momento, aparece sola.' : 'Revisa tu internet. Se actualiza sola.');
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
  async function enviar(datos, accion) {
    var n = CasaCripto.nonce(), falla = { ok: false, texto: 'No se pudo mandar. Revisa tu internet e intenta otra vez.' };
    var cuerpo = await CasaCripto.sellar(S.d, 'pedir', { nonce: n, ts: Math.round(ahora()), accion: accion || 'votar', datos: datos });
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
  var TXT = { hay: 'Hay en casa', revisar: '¿Todavía hay?', falta: 'Se acabó y no está pedido', pedido: 'Pedido para el siguiente súper' };
  function fijo(x) {
    var id = esc(x[0]), h;
    if (S.editar) h = '<input data-cant="' + id + '" maxlength="30" value="' + esc(x[2]) + '" aria-label="Cuánto se pide de ' + esc(x[1]) + '"><button type="button" class="leve" data-a="quitar" data-id="' + id + '">Quitar</button>';
    else if (x[4] === 'pedido') h = x[5] ? '<button type="button" class="leve" data-a="deshacer" data-id="' + id + '">Deshacer</button>' : '';
    else h = (x[4] === 'revisar' ? '<button type="button" class="sihay" data-a="hay" data-id="' + id + '">Sí hay</button>' : '')
      + '<button type="button" class="acabo" data-a="acabo" data-id="' + id + '">' + (x[4] === 'falta' ? 'Pedir' : 'Ya se acabó') + '</button>';
    return '<article class="fijo ' + esc(x[4]) + '"><span class="emo" aria-hidden="true">' + esc(x[3] || '🛒') + '</span><div class="que"><b>' + esc(x[1]) + '</b><small>' + esc(TXT[x[4]] || '') + (x[2] ? '<br>Se pide: ' + esc(x[2]) : '') + '</small></div><div class="botones">' + h + '</div></article>';
  }
  function pintarCasa() {
    var f = document.activeElement; if (f && f.getAttribute && f.getAttribute('data-cant')) return;
    $('barra').className = 'oculto'; $('antojo').className = 'oculto'; $('nuevo').className = '';
    $('cab').innerHTML = '<h1>Siempre en casa</h1><p>Toca «Ya se acabó» y llega en el siguiente súper. Se pide una sola vez.</p>';
    $('cuerpo').innerHTML = S.b.map(fijo).join('') + (S.b.length ? '<button type="button" class="editar" data-a="editar">' + (S.editar ? 'Listo' : 'Cambiar cantidades o quitar') + '</button>' : '');
  }
  function basico(d, antes) {
    return enviar(d, 'basico').then(function (r) {
      if (!r.ok) { if (antes) S.b = antes; avisar(r.texto || 'No se pudo guardar. Intenta otra vez.', true); pintar(); }
      return r;
    });
  }
  function cambiarFijo(id, est, des) { S.b = S.b.map(function (x) { return x[0] === id ? [x[0], x[1], x[2], x[3], est, des] : x; }); pintar(); }
  async function accionCasa(a, id, b) {
    var antes = S.b, x = S.b.filter(function (y) { return y[0] === id; })[0];
    if (a === 'editar') { S.editar = !S.editar; pintar(); return; }
    if (a === 'agregar') {
      var n = $('n-nombre').value.trim(), c = $('n-cant').value.trim();
      if (n.length < 2) { avisar('Escribe qué quieres que siempre haya.', true); $('n-nombre').focus(); return; }
      b.disabled = true; b.textContent = 'Agregando…';
      var r = await basico({ que: 'agregar', nombre: n, cantidad: c });
      b.disabled = false; b.textContent = 'Que siempre haya';
      if (r.ok) { $('n-nombre').value = ''; $('n-cant').value = ''; avisar(r.ya ? 'Ya estaba: ' + r.nombre : 'Listo, siempre habrá: ' + r.nombre); }
      return;
    }
    if (a === 'unavez') {
      var n1 = $('n-nombre').value.trim(), c1 = $('n-cant').value.trim();
      if (n1.length < 2) { avisar('Escribe qué quieres pedir.', true); $('n-nombre').focus(); return; }
      b.disabled = true; b.textContent = 'Agregando…';
      var r1 = await basico({ que: 'unavez', nombre: n1, cantidad: c1 });
      b.disabled = false; b.textContent = 'Solo esta vez';
      if (r1.ok) { $('n-nombre').value = ''; $('n-cant').value = ''; avisar(r1.ya ? 'Ya estaba pedido: ' + r1.nombre : 'En la lista: ' + r1.nombre); }
      return;
    }
    if (!x) return;
    if (a === 'acabo') { cambiarFijo(id, 'pedido', 1); avisar('Pedido: ' + x[1] + (x[2] ? ', ' + x[2] : '')); }
    else if (a === 'deshacer') { cambiarFijo(id, 'hay', 0); avisar('Se quitó del pedido'); }
    else if (a === 'hay') { cambiarFijo(id, 'hay', 0); avisar('Anotado: sí hay'); }
    else if (a === 'quitar') { S.b = S.b.filter(function (y) { return y[0] !== id; }); pintar(); avisar(x[1] + ' ya no es de siempre'); }
    await basico({ que: a, id: id }, antes);
  }
  var ESTADOS = { pendiente: 'Buscando en recetas probadas. Tarda unos minutos.', listo: 'Lista, adaptada a la casa', fallo: 'No encontré una confiable. Prueba con otras palabras.' };
  function pintarPedidos() {
    $('barra').className = 'oculto'; $('nuevo').className = 'oculto';
    if (S.r) { $('antojo').className = 'oculto'; pintarReceta(); return; }
    $('antojo').className = '';
    $('cab').innerHTML = '<h1>Pedir receta</h1><p>Aster la busca en foros y cocineros de verdad y la ajusta a lo que hay en casa.</p>';
    $('cuerpo').innerHTML = S.p.map(function (x) {
      var b = x[2] === 'listo' && x[3] ? '<button type="button" class="leer" data-a="ver" data-id="' + esc(x[3]) + '">Ver</button>' : '';
      return '<article class="fijo' + (x[2] === 'pendiente' ? ' espera' : '') + '"><span class="emo" aria-hidden="true">' + (x[2] === 'listo' ? '📖' : x[2] === 'fallo' ? '🤷' : '🔎') + '</span><div class="que"><b>' + esc(x[4] || x[1]) + '</b><small>' + esc((x[2] === 'fallo' && x[5]) || ESTADOS[x[2]] || '') + '</small></div><div class="botones">' + b + '</div></article>';
    }).join('');
  }
  function pintarReceta() {
    var r = S.r;
    $('cab').innerHTML = '<button type="button" class="volver" data-a="volver">Volver</button><h1>' + esc(r.nombre) + '</h1><p>' + esc(r.d ? [r.d.porciones ? r.d.porciones + ' porciones' : '', tiempo(r.d.min)].filter(Boolean).join(', ') : 'Abriendo la receta…') + '</p>';
    if (!r.d) { $('cuerpo').innerHTML = ''; return; }
    var d = r.d;
    $('cuerpo').innerHTML = '<div class="receta"><p>' + esc(d.resumen) + '</p><button type="button" class="principal" data-a="alsuper" data-id="' + esc(d.id) + '"' + (r.pedida ? ' disabled' : '') + '>' + (r.pedida ? 'Ya está en el súper' : 'Agregar al súper lo que falta') + '</button>'
      + '<h2>Ingredientes</h2>' + d.ingredientes.map(function (i) { return '<div class="ing"><span>' + esc(i[0]) + '</span><div><b>' + esc(i[1]) + '</b>' + (i[2] ? '<small>' + esc(i[2]) + '</small>' : '') + '</div></div>'; }).join('')
      + '<h2>Preparación</h2><ol>' + d.pasos.map(function (p) { return '<li><b>' + esc(p[0]) + '</b><p>' + esc(p[1]) + '</p>' + (p[2] ? '<small>Está listo cuando: ' + esc(p[2]) + '</small>' : '') + '</li>'; }).join('') + '</ol>'
      + (d.guardar ? '<h2>Guardar y congelar</h2><p>' + esc(d.guardar) + '</p>' : '')
      + (d.notas.length ? '<h2>Notas</h2>' + d.notas.map(function (n) { return '<p>' + esc(n) + '</p>'; }).join('') : '')
      + (d.fuente ? '<a href="' + esc(d.fuente.url) + '" target="_blank" rel="noopener noreferrer">Receta base: ' + esc(d.fuente.nombre) + '</a>' : '') + '</div>';
  }
  async function abrirReceta(id, nombre, de) {
    S.r = { id: id, nombre: nombre, d: null, de: de }; S.fija = true; S.tab = 'receta'; pintar(); window.scrollTo(0, 0);
    var t = '', n = 1;
    for (var i = 0; i < n && i < 12; i++) {
      var x = await enviar({ que: 'ver', id: id, parte: i }, 'receta');
      if (!S.r || S.r.id !== id) return;
      if (!x.ok) { avisar(x.texto || 'No se pudo abrir la receta.', true); cerrarReceta(); return; }
      t += x.trozo; n = x.partes;
    }
    try { S.r.d = JSON.parse(t); } catch (e) { avisar('No se pudo abrir la receta.', true); cerrarReceta(); return; }
    pintar();
  }
  function cerrarReceta() { var de = S.r && S.r.de; S.r = null; if (de) S.tab = de; pintar(); window.scrollTo(0, 0); }
  async function accionReceta(a, id, b) {
    if (a === 'volver') { cerrarReceta(); return; }
    if (a === 'ver') { var x = S.p.filter(function (y) { return y[3] === id; })[0]; abrirReceta(id, x ? x[4] : 'Receta'); return; }
    if (a === 'alsuper') {
      b.disabled = true; b.textContent = 'Agregando…';
      var s = await enviar({ que: 'super', id: id }, 'receta');
      if (s.ok) { if (S.r) S.r.pedida = true; avisar(s.agregados.length ? 'En la lista: ' + s.agregados.join(', ') : 'No falta nada: ya hay o ya está pedido'); }
      else avisar(s.texto || 'No se pudo agregar.', true);
      if (S.r) pintar();
      return;
    }
    if (a !== 'pedir') return;
    var t = $('n-receta').value.trim();
    if (t.length < 4) { avisar('Escribe qué se te antoja.', true); $('n-receta').focus(); return; }
    b.disabled = true; b.textContent = 'Mandando…';
    var r = await enviar({ que: 'pedir', texto: t }, 'receta');
    b.disabled = false; b.textContent = 'Buscar receta';
    if (!r.ok) { avisar(r.texto || 'No se pudo mandar. Intenta otra vez.', true); return; }
    $('n-receta').value = ''; $('n-receta').blur(); avisar(r.ya ? 'Esa ya la habían pedido' : 'Aster ya la está buscando');
  }
  document.addEventListener('change', async function (ev) {
    var id = ev.target.getAttribute && ev.target.getAttribute('data-cant'); if (!id || !ev.target.value.trim()) return;
    var c = ev.target.value.trim(), antes = S.b;
    S.b = S.b.map(function (x) { return x[0] === id ? [x[0], x[1], c, x[3], x[4], x[5]] : x; });
    var r = await basico({ que: 'agregar', id: id, cantidad: c }, antes); if (r.ok) avisar('Cantidad guardada');
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter') return;
    if (ev.target.id === 'n-nombre') $('n-cant').focus();
    else if (ev.target.id === 'n-cant') { ev.target.blur(); document.querySelector('[data-a="agregar"]').click(); }
    else if (ev.target.getAttribute && ev.target.getAttribute('data-cant')) ev.target.blur();
  });
  function pintar() {
    if (S.fin || (!S.v && !S.b)) return;
    if (!S.fija) S.tab = S.v && S.v.estado === 'abierta' && !S.v.listo ? 'votar' : S.b ? 'casa' : 'votar';
    $('pest').className = S.b ? '' : 'oculto';
    Array.prototype.forEach.call($('pest').children, function (x) { x.setAttribute('aria-current', String(x.getAttribute('data-id') === S.tab)); });
    if (S.tab === 'casa' && S.b) { pintarCasa(); return; }
    if (S.tab === 'receta') { pintarPedidos(); return; }
    $('nuevo').className = 'oculto'; $('antojo').className = 'oculto';
    var v = S.v; if (!v) { mensaje('Todavía no hay votación', 'Cuando abra, aparece aquí sola.'); return; }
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
        + (u ? '<a class="foto" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer" aria-label="Ver video de ' + esc(r[1]) + '">' + dentroFoto + '</a>' : '<button type="button" class="foto" data-a="leer" data-id="' + esc(id) + '" data-n="' + esc(r[1]) + '" aria-label="Ver receta de ' + esc(r[1]) + '">' + dentroFoto + '<span class="ver">Receta</span></button>')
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
    var b = ev.target.closest ? ev.target.closest('[data-a]') : null; if (!b || S.fin) return;
    var a = b.getAttribute('data-a'), id = b.getAttribute('data-id');
    if (a === 'pest') { S.fija = true; S.tab = id; S.editar = false; S.r = null; pintar(); window.scrollTo(0, 0); return; }
    if (S.tab === 'casa' && S.b) { accionCasa(a, id, b); return; }
    if (S.tab === 'receta') { accionReceta(a, id, b); return; }
    if (a === 'leer') { abrirReceta(id, b.getAttribute('data-n'), 'votar'); return; }
    if (!S.v || S.enviando) return;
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
    var gb = leer(LS_BASICOS);
    if (gb) { try { var ob = await CasaCripto.abrir(S.d, 'estado', gb); S.b = ob.lista; S.bts = ob.ts; pintar(); } catch (e) { quitar(LS_BASICOS); } }
    var gp = leer(LS_PEDIDOS);
    if (gp) { try { var op = await CasaCripto.abrir(S.d, 'estado', gp); S.p = op.lista; S.pts = op.ts; } catch (e) { quitar(LS_PEDIDOS); } }
    conectar();
    BROKERS.forEach(function (u) { mqtt(u).catch(function () { return null; }); });
    await refrescar();
    setInterval(function () { if (document.hidden || S.fin) return; conectar(); if (!S.v && !S.b) refrescar(); }, 20000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && !S.fin) { conectar(); refrescar(); } });
    window.addEventListener('online', function () { conectar(); refrescar(); });
  }
  iniciar();
})();
