/* app.js - app Casa: la sopladora y las ventanas, sin red privada.
   La pagina no trae datos: el estado llega CIFRADO por el relevo (ntfy.sh) y solo esta llave lo abre. Los botones
   mandan un pedido cifrado; la PC lo ejecuta con la misma logica del panel y contesta cifrado.
   Tarjetas y textos: los del panel (ui/sopladora.js); los nombres llegan cifrados con el estado. */
(function () {
  'use strict';
  var RELEVO = 'https://ntfy.sh';
  // Los pedidos salen por MQTT (WSS) a dos brokers: desde el 16-dic-2026 ntfy.sh no deja publicar desde paginas web.
  var BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  var MQ = {};
  var LS_LLAVE = 'casa-llave-v1', LS_ESTADO = 'casa-estado-v1', LS_VISTO = 'casa-visto-', LS_CHECK = 'casa-check-';
  var S = { d: null, v: null, ts: 0, latido: 60, desfase: 0, conectado: false, es: null, esIntento: 0, pendientes: {},
    modo: null, elegir: null, confirmar: null, cancelarId: null, revocado: false, primera: false };
  var N = { sopla: '', cierra: '' };

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function ahora() { return Date.now() + S.desfase; }
  function vibra(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* nada */ } }
  function guardarLs(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* nada */ } }
  function leerLs(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  // ------------------------------------------------------------------ hora en 12 h (igual que el panel)
  function hora12DeHM(h, m) {
    h = Number(h); m = Number(m);
    if (!isFinite(h) || !isFinite(m) || h < 0 || h > 24 || m < 0 || m > 59) return null;
    h = h % 24;
    return (h % 12 === 0 ? 12 : h % 12) + ':' + (m < 10 ? '0' : '') + m + '\u00a0' + (h < 12 ? 'a.' : 'p.') + '\u00a0m.';
  }
  function partesMx(t) {
    var p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t));
    var v = {}; p.forEach(function (y) { v[y.type] = y.value; });
    return { fecha: v.year + '-' + v.month + '-' + v.day, hora: v.hour + ':' + v.minute, h: Number(v.hour), m: Number(v.minute) };
  }
  function hora12(x) {
    if (x === null || x === undefined || x === '') return '';
    if (typeof x === 'string') { var m = /^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*$/.exec(x); if (m) return hora12DeHM(m[1], m[2]) || x; }
    var t = typeof x === 'number' ? x : Date.parse(x);
    if (!isFinite(t)) return typeof x === 'string' ? x : '';
    var p = partesMx(t); return hora12DeHM(p.h, p.m) || '';
  }

  // ------------------------------------------------------------------ aviso flotante y botones con respuesta inmediata
  function avisar(texto, tipo) {
    var caja = $('aviso-flotante');
    caja.className = 'aviso--' + (tipo || 'aviso');
    caja.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
    caja.textContent = String(texto == null ? '' : texto);
    clearTimeout(avisar._t);
    avisar._t = setTimeout(function () { caja.classList.add('oculto'); }, tipo === 'error' ? 7000 : 4200);
  }
  async function conBoton(boton, textoEnCurso, tarea) {
    if (!boton || boton.disabled) return undefined;
    var antes = boton.textContent;
    boton.disabled = true; vibra(12);
    if (textoEnCurso) boton.textContent = textoEnCurso;
    try { return await tarea(); }
    finally { boton.disabled = false; boton.textContent = antes; }
  }

  // ------------------------------------------------------------------ llave (solo en el fragmento y en este telefono)
  function tomarLlave() {
    var h = location.hash || '';
    var m = /(?:^#|&)k=([A-Za-z0-9_-]{43})(?:&|$)/.exec(h);
    if (h) { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* nada */ } }
    if (m && CasaCripto.llaveValida(m[1])) {
      if (leerLs(LS_LLAVE) !== m[1]) { guardarLs(LS_LLAVE, m[1]); try { localStorage.removeItem(LS_ESTADO); } catch (e) { /* nada */ } }
      return m[1];
    }
    var g = leerLs(LS_LLAVE);
    return g && CasaCripto.llaveValida(g) ? g : null;
  }
  function revocar() {
    S.revocado = true;
    try { localStorage.removeItem(LS_LLAVE); localStorage.removeItem(LS_ESTADO); } catch (e) { /* nada */ }
    if (S.es) { try { S.es.close(); } catch (e) { /* nada */ } S.es = null; }
    pantallaSinLlave('Este enlace ya no sirve', 'Pide uno nuevo y ábrelo desde este celular.');
  }

  // ------------------------------------------------------------------ relevo: recibir
  var cola = Promise.resolve();
  function recibir(m) { cola = cola.then(function () { return aplicar(m); }).catch(function () { /* nada */ }); return cola; }
  async function aplicar(m) {
    if (!m || !S.d) return;
    if (m.event === 'open' && m.time) { S.desfase = m.time * 1000 - Date.now(); return; }
    if (m.event !== 'message' || typeof m.message !== 'string') return;
    if (m.topic === S.d.temas.estado) {
      var o; try { o = await CasaCripto.abrir(S.d, 'estado', m.message); } catch (e) { return; }
      if (o && o.tipo === 'revocado') { revocar(); return; }
      if (!o || o.tipo !== 'estado' || !o.vista || !(o.ts >= S.ts)) return;
      ponerEstado(o);
      guardarLs(LS_ESTADO, JSON.stringify({ m: m.message }));
      pintar();
    } else if (m.topic === S.d.temas.respuesta) {
      var r; try { r = await CasaCripto.abrir(S.d, 'respuesta', m.message); } catch (e) { return; }
      var fin = r && S.pendientes[r.nonce];
      if (fin) { delete S.pendientes[r.nonce]; fin(r); }
    }
  }
  function ponerEstado(o) {
    S.ts = o.ts; S.v = o.vista; S.latido = Number(o.latido_min) || 60;
    N.sopla = (o.vista.nombres && o.vista.nombres.sopla) || '';
    N.cierra = (o.vista.nombres && o.vista.nombres.cierra) || '';
  }
  async function sondear(tema, desde) {
    var r = await fetch(RELEVO + '/' + tema + '/json?poll=1&since=' + desde, { cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (!r.ok) throw new Error('relevo ' + r.status);
    var lineas = (await r.text()).split('\n');
    for (var i = 0; i < lineas.length; i++) { if (!lineas[i].trim()) continue; try { await recibir(JSON.parse(lineas[i])); } catch (e) { /* linea rota */ } }
  }
  async function leerEstado() {
    try { await sondear(S.d.temas.estado, '12h'); S.ultimaLectura = Date.now(); }
    catch (e) { /* sin red: se queda lo guardado */ }
    if (!S.v && !S.primera) { S.primera = true; pintar(); }
    pintarVivo();
  }
  function conectar() {
    if (!S.d || S.revocado || typeof EventSource === 'undefined') return;
    if (S.es && S.es.readyState !== 2) return;
    var es = new EventSource(RELEVO + '/' + S.d.temas.estado + ',' + S.d.temas.respuesta + '/sse');
    S.es = es;
    es.onopen = function () { S.conectado = true; S.esIntento = 0; pintarVivo(); leerEstado(); };
    es.onmessage = function (e) { try { recibir(JSON.parse(e.data)); } catch (x) { /* nada */ } };
    es.onerror = function () {
      S.conectado = false; pintarVivo();
      if (es.readyState === 2) {
        S.esIntento = Math.min(S.esIntento + 1, 6);
        setTimeout(conectar, Math.min(60000, 2500 * Math.pow(2, S.esIntento)));
      }
    };
  }

  // ------------------------------------------------------------------ relevo: pedir (cifrado) y esperar la respuesta
  function idCliente() { return 'c' + CasaCripto.nonce().replace(/[^A-Za-z0-9]/g, '').slice(0, 20); }
  function mqtt(url) {
    var m = MQ[url];
    if (m && m.c && m.c.listo) return Promise.resolve(m.c);
    if (m && m.p) return m.p;
    var c = new CasaMqtt.Cliente({ url: url, idCliente: idCliente(), mantener: 50, tiempo: 8000 });
    var p = c.conectar().then(function () { MQ[url] = { c: c }; return c; }, function (e) { MQ[url] = null; throw e; });
    MQ[url] = { p: p };
    return p;
  }
  function calentar() { BROKERS.forEach(function (u) { mqtt(u).catch(function () { /* se reintenta al usarlo */ }); }); }
  function publicarPedido(tema, cuerpo) {
    return new Promise(function (listo) {
      var faltan = BROKERS.length, bien = false;
      BROKERS.forEach(function (u) {
        mqtt(u).then(function (c) { c.publicar(tema, cuerpo); if (!bien) { bien = true; listo(true); } })
          .catch(function () { /* el otro broker */ })
          .then(function () { faltan--; if (!faltan && !bien) listo(false); });
      });
    });
  }
  async function enviar(accion, datos) {
    if (navigator.onLine === false) return { ok: false, texto: 'Sin conexión. Intenta otra vez.' };
    var n = CasaCripto.nonce();
    var cuerpo = await CasaCripto.sellar(S.d, 'pedir', { nonce: n, ts: Math.round(ahora()), accion: accion, datos: datos || {} });
    var espera = new Promise(function (listo) {
      S.pendientes[n] = listo;
      setTimeout(function () { if (S.pendientes[n]) { delete S.pendientes[n]; listo({ ok: false, error: 'sin_respuesta', texto: 'La casa no contestó. Revisa tu internet e intenta otra vez.' }); } }, 30000);
    });
    if (!(await publicarPedido(S.d.temas.pedir, cuerpo))) { delete S.pendientes[n]; return { ok: false, texto: 'Sin conexión. Intenta otra vez.' }; }
    var vuelta = setInterval(function () { if (!S.conectado && S.pendientes[n]) sondear(S.d.temas.respuesta, '2m').catch(function () {}); }, 2500);
    try { return await espera; } finally { clearInterval(vuelta); }
  }

  // ------------------------------------------------------------------ pantalla
  var ICONO = {
    viento: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h11a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h7"/></svg>',
    ventana: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3.5" width="16" height="17" rx="1.5"/><path d="M12 3.5v17M4 12h16"/></svg>',
    reloj: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    ok: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
  };
  function faltaTxt(iso) {
    var min = Math.round((Date.parse(iso) - ahora()) / 60000);
    if (min <= 0) return 'Ya es la hora';
    if (min < 60) return 'Faltan ' + min + ' min';
    var h = Math.floor(min / 60), m = min % 60;
    if (h >= 24) { var dd = Math.floor(h / 24), hh = h % 24; return 'Faltan ' + dd + (dd === 1 ? ' día' : ' días') + (hh ? ' ' + hh + ' h' : ''); }
    return 'Faltan ' + h + ' h' + (m ? ' ' + m + ' min' : '');
  }
  function diaYHora(s) { return s.dia_txt + ' a las ' + hora12(s.hora); }
  function cuando(s) { var d = s.dia_txt === 'hoy' ? 'Hoy' : s.dia_txt.charAt(0).toUpperCase() + s.dia_txt.slice(1); return d + ' a las ' + hora12(s.hora); }
  function hace(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return 'hace un momento';
    var m = Math.round(s / 60); if (m < 60) return 'hace ' + m + ' min';
    var h = Math.round(m / 60); if (h < 24) return 'hace ' + h + ' h';
    var d = Math.round(h / 24); return 'hace ' + d + (d === 1 ? ' día' : ' días');
  }

  function pantallaSinLlave(titulo, texto) {
    document.body.className = '';
    $('cab-txt').innerHTML = '<h1>Casa</h1>';
    $('vivo').className = 'vivo oculto';
    $('tarjeta').innerHTML = '<div class="tarjeta sin-llave">' + '<span class="sopl-ico-grande">' + ICONO.ventana + '</span><h2>' + esc(titulo) + '</h2><p>' + esc(texto) + '</p></div>';
  }

  function pintarVivo() {
    var el = $('vivo');
    if (!S.d || S.revocado) return;
    el.classList.remove('oculto');
    var t = '';
    var edad = S.ts ? ahora() - S.ts : null;
    var fresco = edad !== null && edad <= (S.latido + 15) * 60000;
    if (S.conectado && fresco) { el.className = 'vivo en-linea'; t = 'En vivo · actualizado ' + hace(edad); }
    else if (S.conectado && edad === null) { el.className = 'vivo'; t = 'Conectado · esperando a la casa'; }
    else if (S.conectado) { el.className = 'vivo sin-red'; t = 'La casa no ha respondido · lo último es de ' + hace(edad); }
    else { el.className = 'vivo sin-red'; t = edad === null ? 'Sin conexión. Se actualiza solo cuando vuelva el internet.' : 'Sin conexión · lo último es de ' + hace(edad); }
    el.innerHTML = '<span class="vivo-punto" aria-hidden="true"></span><span>' + esc(t) + '</span>';
  }

  function pintarCabecera() {
    var v = S.v, norma = v && v.papel === 'norma';
    document.body.className = v ? 'papel-' + v.papel : '';
    $('cab-ico').innerHTML = norma ? ICONO.ventana : ICONO.viento;
    var nombre = v ? (norma ? N.cierra : N.sopla) : '';
    $('cab-txt').innerHTML = '<h1>' + (nombre ? 'Hola, ' + esc(nombre) : 'Casa') + '</h1><p>' + (v ? (norma ? 'Ventanas y sopladora' : 'Sopladora') : 'Casa') + '</p>';
  }

  // ---------------- quien cierra las ventanas
  function visto(s) { return leerLs(LS_VISTO + s.id + '-' + s.estado) === '1'; }
  function htmlNorma(v) {
    var s = v.actual && !visto(v.actual) ? v.actual : null;
    var esProxima = false;
    if (!s && v.proxima) { s = v.proxima; esProxima = true; }
    if (!s) {
      return '<div class="sopl-norma sopl-norma-lista vacia"><span class="sopl-ico-grande">' + ICONO.ventana + '</span>'
        + '<h3>Sin sopladas agendadas</h3><p>Cuando ' + esc(N.sopla) + ' vaya a soplar, aquí te sale con ' + esc(String(v.aviso_min || 30)) + ' min para cerrar las ventanas.</p></div>';
    }
    var e = s.estado_efectivo;
    if (e === 'terminada' || e === 'cancelada') {
      return '<div class="sopl-norma sopl-norma-abre"><span class="sopl-ico-grande sopl-ico-ok">' + ICONO.ventana + '</span>'
        + '<h3>Ya puedes abrir las ventanas ✅</h3>'
        + '<p>' + (e === 'cancelada' ? esc(N.sopla) + ' ya no va a soplar.' : (s.terminada_ts ? esc(N.sopla) + ' terminó de soplar a las ' + esc(hora12(s.terminada_ts)) : esc(N.sopla) + ' ya terminó de soplar.')) + '</p>'
        + '<button type="button" class="sec" data-a="visto" data-id="' + esc(s.id) + '" data-estado="' + esc(s.estado) + '">Entendido</button></div>';
    }
    if (e === 'soplando') {
      return '<div class="sopl-norma sopl-norma-sopla"><span class="sopl-ico-grande">' + ICONO.viento + '</span>'
        + '<h3>' + esc(N.sopla) + ' está soplando</h3><p>Mantén las ventanas cerradas. Te avisamos cuando termine.</p>'
        + (s.ventanas_cerradas_ts ? '' : '<button type="button" class="sopl-norma-btn" data-a="cerre" data-id="' + esc(s.id) + '">Ya cerré las ventanas</button>') + '</div>';
    }
    var hoy = s.dia_txt === 'hoy';
    if (esProxima && !hoy) {
      return '<div class="sopl-norma sopl-norma-prox"><span class="sopl-ico-grande">' + ICONO.reloj + '</span>'
        + '<span class="sopl-et">Próxima soplada</span>'
        + '<h3>' + esc(N.sopla) + ' va a soplar ' + esc(diaYHora(s)) + '</h3>'
        + '<p class="sopl-norma-nota">' + (s.norma_presente ? 'Ese día te avisamos ' + esc(String(v.aviso_min || 30)) + ' min antes para cerrar las ventanas.' : 'Ese día no te toca cerrar las ventanas.') + '</p>'
        + '<p class="sopl-norma-cuenta" data-cuenta="' + esc(s.hora_inicio) + '">' + esc(faltaTxt(s.hora_inicio)) + '</p></div>';
    }
    var cerradas = !!s.ventanas_cerradas_ts;
    var pronto = s.min_para_inicio <= 45;
    return '<div class="sopl-norma ' + (cerradas ? 'sopl-norma-lista' : (pronto ? 'sopl-norma-urge' : '')) + '"><span class="sopl-ico-grande">' + ICONO.ventana + '</span>'
      + '<h3>' + esc(N.sopla) + ' va a soplar ' + esc(diaYHora(s)) + '</h3>'
      + (cerradas ? '<p>Gracias ✅ Mantén las ventanas cerradas hasta que termine.</p>' : '<p>Cierra todas las ventanas de la casa antes.</p>')
      + (!cerradas && !s.norma_presente ? '<p class="sopl-norma-nota">Es fuera de tu horario: ciérralas solo si estás en la casa.</p>' : '')
      + '<p class="sopl-norma-cuenta" data-cuenta="' + esc(s.hora_inicio) + '">' + esc(faltaTxt(s.hora_inicio)) + '</p>'
      + (cerradas ? '' : '<button type="button" class="sopl-norma-btn" data-a="cerre" data-id="' + esc(s.id) + '">Ya cerré las ventanas</button>')
      + '</div>';
  }

  // ---------------- quien sopla
  function lineaNorma(s, v) {
    if (s.norma_texto && !s.norma_presente) return '⚠️ ' + s.norma_texto;
    if (s.ventanas_cerradas_ts) return N.cierra + ' ya cerró las ventanas ✅';
    if (s.aviso_norma_ts) return N.cierra + ' ya sabe: está cerrando las ventanas';
    if (s.min_para_inicio <= (v.aviso_min || 30)) return 'Ya le estamos avisando a ' + N.cierra + ' para que cierre las ventanas' + (s.norma_texto ? ' (' + s.norma_texto + ')' : '');
    return 'A ' + N.cierra + ' le avisamos a las ' + hora12(s.aviso_norma_hora) + ' para que cierre las ventanas' + (s.norma_texto ? ' (' + s.norma_texto + ')' : '');
  }
  function htmlEsteban(v) {
    var s = v.actual, h = '';
    if (v.activo === false) return '<div class="tarjeta sopl"><p class="sopl-linea">El aviso de la sopladora está apagado.</p></div>';
    if (s && s.estado_efectivo === 'soplando') return '<div class="tarjeta sopl">' + htmlSoplando(s) + '</div>';
    if (s && s.estado === 'terminada') {
      h = '<div class="sopl-cab"><span class="sopl-ico sopl-ico-ok">' + ICONO.ok + '</span><div><span class="sopl-et">Sopladora</span>'
        + '<h3>Listo, terminaste de soplar</h3></div></div>'
        + '<p class="sopl-linea">' + (s.aviso_norma_ts || s.ventanas_cerradas_ts ? 'Ya le avisamos a ' + esc(N.cierra) + ' que puede abrir las ventanas.' : 'Quedó anotado.') + '</p>';
      return '<div class="tarjeta sopl">' + h + htmlNueva(v, true) + '</div>';
    }
    h = '<div class="sopl-cab"><span class="sopl-ico">' + ICONO.viento + '</span><div><span class="sopl-et">Sopladora</span>'
      + '<h3>' + (s ? 'Vas a soplar ' + esc(s.dia_txt + ' a las ' + hora12(s.hora)) : '¿Vas a soplar?') + '</h3></div></div>';
    if (s) {
      h += '<p class="sopl-cuenta">' + ICONO.reloj + '<span data-cuenta="' + esc(s.hora_inicio) + '">' + esc(faltaTxt(s.hora_inicio)) + '</span></p>';
      h += '<p class="sopl-linea ' + (s.ventanas_cerradas_ts ? 'sopl-bien' : '') + '">' + esc(lineaNorma(s, v)) + '</p>';
      if (s.origen === 'programada') h += '<p class="sopl-nota">Ya estaba programada. Si hoy no te toca, cámbiala o cancélala.</p>';
      h += '<p class="sopl-nota">Cuando sea la hora: sopla el jardín y también toda la casa, con las ventanas cerradas.</p>';
      if (S.modo === 'mover' && S.elegir === s.id) h += htmlElegir(v, s);
      else if (S.confirmar && S.confirmar.id === s.id) h += htmlConfirmar(S.confirmar);
      else if (S.cancelarId === s.id) {
        h += '<div class="sopl-acc"><button type="button" class="sopl-peligro" data-a="cancelar-si" data-id="' + esc(s.id) + '">Sí, cancelar</button>'
          + '<button type="button" class="sec" data-a="cancelar-no">No</button></div>';
      } else {
        h += '<div class="sopl-acc">'
          + (s.puede && s.puede.mover ? '<button type="button" class="sec" data-a="mover" data-id="' + esc(s.id) + '">Cambiar hora</button>' : '')
          + (s.puede && s.puede.cancelar ? '<button type="button" class="sec" data-a="cancelar" data-id="' + esc(s.id) + '">Cancelar</button>' : '')
          + (s.puede && s.puede.terminar ? '<button type="button" data-a="terminar" data-id="' + esc(s.id) + '">Terminé de soplar</button>' : '')
          + '</div>';
      }
    } else {
      h += '<p class="sopl-linea">Avísale aquí antes de soplar: a ' + esc(N.cierra) + ' le llega un aviso ' + esc(String(v.aviso_min)) + ' min antes para que cierre las ventanas y no se meta el polvo.</p>';
      h += '<p class="sopl-nota">Aprovecha que estén cerradas: sopla el jardín y también toda la casa.</p>';
      h += htmlNueva(v, false);
    }
    var prox = v.proximas || [];
    if (prox.length) {
      h += '<div class="sopl-prox"><span class="sopl-et">También agendadas</span>' + prox.map(function (x) {
        return '<div class="sopl-prox-f"><span>' + esc(cuando(x)) + (x.origen === 'programada' ? ' · programada' : '') + '</span>'
          + '<button type="button" class="sopl-mini" data-a="mover" data-id="' + esc(x.id) + '">Cambiar</button>'
          + '<button type="button" class="sopl-mini" data-a="cancelar" data-id="' + esc(x.id) + '">Cancelar</button></div>'
          + (S.modo === 'mover' && S.elegir === x.id ? htmlElegir(v, x) : '')
          + (S.confirmar && S.confirmar.id === x.id ? htmlConfirmar(S.confirmar) : '')
          + (S.cancelarId === x.id ? '<div class="sopl-acc"><button type="button" class="sopl-peligro" data-a="cancelar-si" data-id="' + esc(x.id) + '">Sí, cancelar</button><button type="button" class="sec" data-a="cancelar-no">No</button></div>' : '');
      }).join('') + '</div>';
    }
    if (v.programa && v.programa.length) {
      h += '<p class="sopl-nota">Programadas: ' + v.programa.map(function (p) { return p.dias.join(' y ').replace('miercoles', 'miércoles').replace('sabado', 'sábado') + ' ' + esc(hora12(p.hora)); }).join(' · ') + '</p>';
    }
    if (v.norma_horario) h += '<p class="sopl-nota">' + esc(v.norma_horario) + '</p>';
    return '<div class="tarjeta sopl">' + h + '</div>';
  }
  function htmlNueva(v, chica) {
    if (S.confirmar && !S.confirmar.id) return htmlConfirmar(S.confirmar);
    if (S.modo === 'nueva' && S.elegir === 'nueva') return htmlElegir(v, null);
    return '<div class="sopl-rapidas' + (chica ? ' sopl-rapidas-chica' : '') + '">'
      + '<button type="button" data-a="en" data-min="30">En 30 min</button>'
      + '<button type="button" data-a="en" data-min="60">En 1 hora</button>'
      + '<button type="button" class="sec" data-a="elegir">Elegir hora</button></div>';
  }
  // Lo más pronto (ahora + aviso, al cuarto de hora): el que mandó la casa o, si ya pasó, el de este reloj.
  function minimo(v) {
    var base = ahora() + (v.aviso_min || 30) * 60000;
    var p = partesMx(base), q = Math.ceil((p.h * 60 + p.m) / 15) * 15;
    var local = q >= 1440 ? { fecha: partesMx(base + 86400000).fecha, hora: '00:00' } : { fecha: p.fecha, hora: (q / 60 < 10 ? '0' : '') + Math.floor(q / 60) + ':' + (q % 60 < 10 ? '0' : '') + (q % 60) };
    var m = v.minimo;
    if (m && (m.fecha > local.fecha || (m.fecha === local.fecha && m.hora >= local.hora))) return m;
    return local;
  }
  function diasDesde(hoy) {
    var nombres = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'], out = [];
    var t0 = Date.parse(hoy + 'T12:00:00Z');
    if (!isFinite(t0)) return out;
    for (var k = 0; k < 7; k++) {
      var d = new Date(t0 + k * 86400000);
      out.push({ fecha: d.toISOString().slice(0, 10), etiqueta: k === 0 ? 'Hoy' : (k === 1 ? 'Mañana' : nombres[d.getUTCDay()]) });
    }
    return out;
  }
  function htmlElegir(v, s) {
    var dias = v.dias || diasDesde(partesMx(ahora()).fecha);
    var mi = minimo(v);
    var fecha = s ? s.fecha : mi.fecha;
    var hora = s ? s.hora : mi.hora || '12:00';
    return '<div class="sopl-elegir">'
      + '<label><span>Día</span><select id="sopl-dia">' + dias.map(function (x) { return '<option value="' + esc(x.fecha) + '"' + (x.fecha === fecha ? ' selected' : '') + '>' + esc(x.etiqueta) + '</option>'; }).join('') + '</select></label>'
      + '<label><span>Hora</span><input type="time" id="sopl-hora" step="300" value="' + esc(hora) + '"></label>'
      + '<p class="sopl-nota">Lo más pronto: ' + esc(hora12(mi.hora)) + ' (' + esc(N.cierra) + ' necesita ' + esc(String(v.aviso_min)) + ' min).'
      + (v.sugerencia && v.sugerencia.inicio && v.minimo && v.sugerencia.inicio !== v.minimo.inicio ? ' ' + esc(N.cierra) + ' puede cerrar desde ' + esc(v.sugerencia.texto) + '.' : '') + '</p>'
      + '<div class="sopl-acc"><button type="button" data-a="guardar-hora" data-id="' + esc(s ? s.id : '') + '">' + (s ? 'Cambiar a esa hora' : 'Agendar') + '</button>'
      + '<button type="button" class="sec" data-a="cerrar">Cancelar</button></div></div>';
  }
  function htmlConfirmar(c) {
    return '<div class="sopl-confirmar" role="alert"><p class="sopl-linea sopl-ojo">⚠️ ' + esc((c.norma && c.norma.texto) || (N.cierra + ' no está a esa hora')) + '</p>'
      + '<p class="sopl-nota">Elegiste ' + esc((c.dia_txt || '') + ' a las ' + hora12(c.hora)) + '</p>'
      + '<div class="sopl-acc">'
      + (c.sugerencia ? '<button type="button" data-a="usar-sug" data-fecha="' + esc(c.sugerencia.fecha) + '" data-hora="' + esc(c.sugerencia.hora) + '">' + esc(c.sugerencia.texto) + '</button>' : '')
      + '<button type="button" class="sec" data-a="confirmar-igual">Agendar igual</button>'
      + '<button type="button" class="sec" data-a="cerrar">Cancelar</button></div></div>';
  }
  function htmlSoplando(s) {
    var marcados = {};
    try { marcados = JSON.parse(leerLs(LS_CHECK + s.id) || '{}') || {}; } catch (e) { marcados = {}; }
    var items = [['jardin', 'El jardín'], ['alrededor', 'Alrededor de toda la casa'], ['entradas', 'Ventanas, entradas y cochera']];
    return '<div class="sopl-cab"><span class="sopl-ico sopl-ico-ya">' + ICONO.viento + '</span><div><span class="sopl-et">Sopladora · ahora</span>'
      + '<h3>Hora de soplar</h3></div></div>'
      + '<p class="sopl-grande">Aprovecha que las ventanas están cerradas: sopla el jardín y también toda la casa.</p>'
      + '<ul class="sopl-check">' + items.map(function (it) {
        return '<li><button type="button" class="' + (marcados[it[0]] ? 'on' : '') + '" data-a="check" data-id="' + esc(s.id) + '" data-k="' + it[0] + '" aria-pressed="' + (marcados[it[0]] ? 'true' : 'false') + '">'
          + '<span class="sopl-caja">' + (marcados[it[0]] ? ICONO.ok : '') + '</span>' + esc(it[1]) + '</button></li>';
      }).join('') + '</ul>'
      + '<p class="sopl-linea ' + (s.ventanas_cerradas_ts ? 'sopl-bien' : '') + '">'
      + esc(s.ventanas_cerradas_ts ? N.cierra + ' ya cerró las ventanas ✅' : (s.norma_presente ? N.cierra + ' aún no confirma que cerró' : N.cierra + ' no está; nadie cerró las ventanas')) + '</p>'
      + '<button type="button" class="sopl-terminar" data-a="terminar" data-id="' + esc(s.id) + '">Terminé de soplar</button>';
  }

  function pintar() {
    if (S.revocado || !S.d) return;
    pintarCabecera(); pintarVivo();
    var t = $('tarjeta');
    var foco = document.activeElement;
    if (foco && t.contains(foco) && (foco.id === 'sopl-hora' || foco.id === 'sopl-dia')) return;
    if (!S.v) {
      t.innerHTML = S.primera ? '<div class="tarjeta vacia"><h3>Todavía no hay datos</h3><p>En cuanto la casa conteste, aquí aparece. Deja la app abierta un momento.</p></div>'
        : '<div class="cargando">Abriendo…</div>';
      return;
    }
    t.innerHTML = S.v.papel === 'norma' ? htmlNorma(S.v) : htmlEsteban(S.v);
  }
  function tictac() {
    if (document.hidden) return;
    document.querySelectorAll('[data-cuenta]').forEach(function (x) { x.textContent = faltaTxt(x.getAttribute('data-cuenta')); });
    pintarVivo();
  }

  // ------------------------------------------------------------------ botones
  function textoDe(r, porDefecto) { return (r && r.texto) || porDefecto; }
  async function agendar(cuerpo, id) {
    if (id) cuerpo.id = id;
    var r = await enviar(id ? 'mover' : 'agendar', cuerpo);
    if (r && r.error === 'confirmar') {
      S.confirmar = { id: id || null, cuerpo: cuerpo, norma: r.norma, dia_txt: r.dia_txt, hora: r.hora, sugerencia: r.sugerencia };
      S.modo = null; S.elegir = null; pintar(); return;
    }
    if (!r || !r.ok) { avisar(textoDe(r, 'No se pudo guardar.'), 'error'); return; }
    S.confirmar = null; S.modo = null; S.elegir = null;
    vibra(30);
    var s = r.soplada || {};
    avisar('Listo: ' + (id ? 'cambió a ' : 'agendada para ') + (s.dia_txt || '') + ' a las ' + hora12(s.hora) + (s.norma_presente ? ' · ' + N.cierra + ' tendrá el aviso' : ''), 'ok');
    pintar();
  }
  document.addEventListener('click', function (ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('[data-a]') : null;
    if (!b || !S.v) return;
    var a = b.getAttribute('data-a'), id = b.getAttribute('data-id');
    var corre = function (txt, fn) { return conBoton(b, txt, fn); };
    if (a === 'en') corre('Guardando…', function () { return agendar({ en_min: Number(b.getAttribute('data-min')) }, null); });
    else if (a === 'elegir') { S.modo = 'nueva'; S.elegir = 'nueva'; S.confirmar = null; pintar(); }
    else if (a === 'mover') { S.modo = 'mover'; S.elegir = id; S.confirmar = null; S.cancelarId = null; pintar(); }
    else if (a === 'cerrar') { S.modo = null; S.elegir = null; S.confirmar = null; pintar(); }
    else if (a === 'guardar-hora') {
      var hora = ($('sopl-hora') || {}).value, fecha = ($('sopl-dia') || {}).value;
      if (!hora) { avisar('Elige la hora.', 'aviso'); return; }
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      corre('Guardando…', function () { return agendar({ hora: hora, fecha: fecha }, id || null); });
    }
    else if (a === 'usar-sug') { var c = S.confirmar || {}; corre('Guardando…', function () { return agendar({ hora: b.getAttribute('data-hora'), fecha: b.getAttribute('data-fecha') }, c.id); }); }
    else if (a === 'confirmar-igual') { var c2 = S.confirmar || {}; corre('Guardando…', function () { var x = Object.assign({}, c2.cuerpo, { confirmar: true }); delete x.id; return agendar(x, c2.id); }); }
    else if (a === 'cancelar') { S.cancelarId = id; S.modo = null; S.confirmar = null; pintar(); }
    else if (a === 'cancelar-no') { S.cancelarId = null; pintar(); }
    else if (a === 'cancelar-si') corre('Cancelando…', async function () {
      var r = await enviar('cancelar', { id: id });
      if (!r || !r.ok) { avisar(textoDe(r, 'No se pudo cancelar.'), 'error'); return; }
      S.cancelarId = null; vibra(30); avisar('Listo, cancelada.', 'ok'); pintar();
    });
    else if (a === 'terminar') corre('Guardando…', async function () {
      var r = await enviar('terminar', { id: id });
      if (!r || !r.ok) { avisar(textoDe(r, 'No se pudo guardar.'), 'error'); return; }
      vibra([30, 60, 30]); avisar(textoDe(r, 'Listo.'), 'ok');
      try { localStorage.removeItem(LS_CHECK + id); } catch (e) { /* nada */ }
      pintar();
    });
    else if (a === 'check') {
      var k = b.getAttribute('data-k'), m = {};
      try { m = JSON.parse(leerLs(LS_CHECK + id) || '{}') || {}; } catch (e) { m = {}; }
      m[k] = !m[k]; guardarLs(LS_CHECK + id, JSON.stringify(m)); vibra(15); pintar();
    }
    else if (a === 'cerre') corre('Guardando…', async function () {
      var r = await enviar('ventanas', { id: id });
      if (!r || !r.ok) { avisar(textoDe(r, 'No se pudo guardar.'), 'error'); return; }
      vibra(30); avisar('Gracias. Ya le avisamos a ' + N.sopla + '.', 'ok'); pintar();
    });
    else if (a === 'visto') { guardarLs(LS_VISTO + id + '-' + b.getAttribute('data-estado'), '1'); pintar(); }
  });

  // ------------------------------------------------------------------ arranque
  async function iniciar() {
    if (!window.CasaCripto || !window.CasaMqtt || !window.crypto || !crypto.subtle) { pantallaSinLlave('Este celular no puede abrir la app', 'Actualiza Chrome e inténtalo otra vez.'); return; }
    var llave = tomarLlave();
    if (!llave) { pantallaSinLlave('Abre tu enlace personal', 'Esta app se abre con el enlace que te mandaron por WhatsApp. Tócalo una vez desde este celular y ya se queda guardada.'); return; }
    try { S.d = await CasaCripto.derivar(llave); } catch (e) { pantallaSinLlave('Este enlace no es válido', 'Pide uno nuevo.'); return; }
    var g = null; try { g = JSON.parse(leerLs(LS_ESTADO) || 'null'); } catch (e) { g = null; }
    if (g && g.m) { try { var o = await CasaCripto.abrir(S.d, 'estado', g.m); if (o && o.tipo === 'estado') ponerEstado(o); } catch (e) { /* de otra llave */ } }
    pintar();
    conectar();
    calentar();
    await leerEstado();
    pintar();
    setInterval(tictac, 15000);
    setInterval(function () { if (!document.hidden && !S.conectado) leerEstado(); }, 60000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && S.d) { conectar(); calentar(); leerEstado(); tictac(); } });
    window.addEventListener('online', function () { conectar(); calentar(); leerEstado(); });
    window.addEventListener('offline', function () { S.conectado = false; pintarVivo(); });
    if ('serviceWorker' in navigator) { try { navigator.serviceWorker.register('sw.js'); } catch (e) { /* nada */ } }
  }
  window.casaApp = { estado: S, pintar: pintar };
  iniciar();
})();
