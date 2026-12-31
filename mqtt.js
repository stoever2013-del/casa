/* mqtt.js - cliente MQTT 3.1.1 minimo sobre WebSocket (solo QoS 0: conectar, publicar, suscribir, ping).
   Lo usan la app (para mandar pedidos ya cifrados) y la PC (para escucharlos, conexion SALIENTE).
   Va aparte de ntfy.sh porque desde el 16-dic-2026 ntfy.sh no acepta publicar desde paginas web. */
(function (raiz, fabrica) {
  var m = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = m; else raiz.CasaMqtt = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var te = new TextEncoder(), td = new TextDecoder();
  function largo(n) { var out = []; do { var b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 128; out.push(b); } while (n > 0); return out; }
  function cadena(s) { var b = te.encode(s); return [b.length >> 8, b.length & 255].concat(Array.prototype.slice.call(b)); }
  function paquete(tipo, cuerpo) { return new Uint8Array([tipo].concat(largo(cuerpo.length), cuerpo)); }

  // opciones: { url, idCliente, alMensaje(topic, texto), alEstado(conectado), mantener: segundos }
  function Cliente(op) {
    this.op = op; this.ws = null; this.listo = false; this.resto = new Uint8Array(0); this.pid = 1; this.subs = []; this.ping = null;
  }
  Cliente.prototype.conectar = function () {
    var self = this, op = this.op;
    return new Promise(function (ok, mal) {
      var WS = op.WebSocket || (typeof WebSocket !== 'undefined' ? WebSocket : null);
      if (!WS) { mal(new Error('sin WebSocket')); return; }
      var ws; try { ws = new WS(op.url, ['mqtt']); } catch (e) { mal(e); return; }
      self.ws = ws; ws.binaryType = 'arraybuffer';
      var tope = setTimeout(function () { mal(new Error('tiempo')); try { ws.close(); } catch (e) { /* nada */ } }, op.tiempo || 10000);
      ws.onopen = function () {
        var cuerpo = cadena('MQTT').concat([4, 2, 0, op.mantener || 50], cadena(op.idCliente));
        ws.send(paquete(0x10, cuerpo));
      };
      ws.onmessage = function (ev) {
        self.visto = Date.now();
        var d = new Uint8Array(ev.data instanceof ArrayBuffer ? ev.data : (ev.data && ev.data.buffer ? ev.data.buffer : new ArrayBuffer(0)));
        var junto = new Uint8Array(self.resto.length + d.length); junto.set(self.resto, 0); junto.set(d, self.resto.length);
        var p = 0;
        while (p + 2 <= junto.length) {
          var tipo = junto[p], mult = 1, n = 0, i = p + 1, b;
          do { if (i >= junto.length) { i = -1; break; } b = junto[i++]; n += (b & 127) * mult; mult *= 128; } while (b & 128);
          if (i < 0 || i + n > junto.length) break;
          var cuerpo = junto.subarray(i, i + n);
          p = i + n;
          if ((tipo & 0xF0) === 0x20) {
            clearTimeout(tope);
            if (cuerpo[1] !== 0) { mal(new Error('rechazado ' + cuerpo[1])); try { ws.close(); } catch (e) { /* nada */ } return; }
            self.listo = true;
            self.ping = setInterval(function () { if (Date.now() - self.visto > (op.mantener || 50) * 2500) { try { ws.close(); } catch (e) { /* nada */ } return; } try { ws.send(new Uint8Array([0xC0, 0])); } catch (e) { /* nada */ } }, ((op.mantener || 50) - 10) * 1000);
            if (op.alEstado) op.alEstado(true);
            ok(self);
          } else if ((tipo & 0xF0) === 0x30 && op.alMensaje) {
            var tl = (cuerpo[0] << 8) | cuerpo[1];
            var topico = td.decode(cuerpo.subarray(2, 2 + tl));
            var desde = 2 + tl + (((tipo >> 1) & 3) > 0 ? 2 : 0);
            try { op.alMensaje(topico, td.decode(cuerpo.subarray(desde))); } catch (e) { /* nada */ }
          }
        }
        self.resto = junto.slice(p);
        if (self.resto.length > 65536) self.resto = new Uint8Array(0);
      };
      ws.onerror = function () { /* lo resuelve onclose */ };
      ws.onclose = function () {
        clearTimeout(tope); if (self.ping) clearInterval(self.ping);
        var era = self.listo; self.listo = false;
        if (era && op.alEstado) op.alEstado(false);
        mal(new Error('cerrado'));
      };
    });
  };
  Cliente.prototype.suscribir = function (temas) {
    if (!this.listo) throw new Error('no conectado');
    var cuerpo = [this.pid >> 8, this.pid & 255];
    this.pid = (this.pid % 65000) + 1;
    for (var i = 0; i < temas.length; i++) cuerpo = cuerpo.concat(cadena(temas[i]), [0]);
    this.ws.send(paquete(0x82, cuerpo));
  };
  Cliente.prototype.publicar = function (tema, texto) {
    if (!this.listo) throw new Error('no conectado');
    var cuerpo = cadena(tema).concat(Array.prototype.slice.call(te.encode(texto)));
    this.ws.send(paquete(0x30, cuerpo));
  };
  Cliente.prototype.cerrar = function () {
    try { if (this.listo) this.ws.send(new Uint8Array([0xE0, 0])); } catch (e) { /* nada */ }
    try { this.ws.close(); } catch (e) { /* nada */ }
    this.listo = false;
  };
  return { Cliente: Cliente };
});
