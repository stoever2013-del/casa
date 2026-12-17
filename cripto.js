/* cripto.js - cifrado de la app (navegador). Gemelo de panel/casa-movil/lib/cripto.js.
   La llave (32 bytes) llega en el fragmento del enlace y nunca sale del telefono. De ella salen con HKDF-SHA256
   la llave AES-256-GCM, el uid (dato autenticado) y los temas del relevo. Mensaje = base64url(iv|cifrado|etiqueta),
   AAD = canal + ':' + uid. Tambien corre en Node (pruebas): usa globalThis.crypto.subtle. */
(function (raiz, fabrica) {
  var m = fabrica(raiz.crypto || (typeof globalThis !== 'undefined' ? globalThis.crypto : null));
  if (typeof module === 'object' && module.exports) module.exports = m; else raiz.CasaCripto = m;
})(typeof self !== 'undefined' ? self : this, function (c) {
  'use strict';
  var sutil = c && c.subtle;
  var te = new TextEncoder(), td = new TextDecoder();
  var SAL = te.encode('casa-movil:v1');

  function aB64u(bytes) {
    var s = ''; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function deB64u(txt) {
    var t = String(txt || '').replace(/-/g, '+').replace(/_/g, '/');
    while (t.length % 4) t += '=';
    var s = atob(t), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function hex(bytes) { var s = ''; for (var i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16); return s; }
  function llaveValida(txt) { return /^[A-Za-z0-9_-]{43}$/.test(String(txt || '')) && deB64u(txt).length === 32; }

  async function derivar(llaveTxt) {
    if (!llaveValida(llaveTxt)) throw new Error('llave');
    var base = await sutil.importKey('raw', deB64u(llaveTxt), 'HKDF', false, ['deriveBits']);
    var bits = async function (info) {
      return new Uint8Array(await sutil.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: SAL, info: te.encode('casa-movil:v1:' + info) }, base, 256));
    };
    var aes = await sutil.importKey('raw', await bits('cifrar'), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return {
      aes: aes,
      uid: hex(await bits('uid')).slice(0, 32),
      temas: { estado: 'c' + hex(await bits('tema-estado')).slice(0, 40), pedir: 'c' + hex(await bits('tema-pedir')).slice(0, 40), respuesta: 'c' + hex(await bits('tema-respuesta')).slice(0, 40) }
    };
  }
  async function sellar(d, canal, obj) {
    var iv = c.getRandomValues(new Uint8Array(12));
    var ct = new Uint8Array(await sutil.encrypt({ name: 'AES-GCM', iv: iv, additionalData: te.encode(canal + ':' + d.uid) }, d.aes, te.encode(JSON.stringify(obj))));
    var out = new Uint8Array(12 + ct.length); out.set(iv, 0); out.set(ct, 12);
    return aB64u(out);
  }
  async function abrir(d, canal, texto) {
    var b = deB64u(String(texto || '').trim());
    if (b.length < 30 || b.length > 16384) throw new Error('tamano');
    var pt = await sutil.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12), additionalData: te.encode(canal + ':' + d.uid) }, d.aes, b.subarray(12));
    return JSON.parse(td.decode(pt));
  }
  function nonce() { return aB64u(c.getRandomValues(new Uint8Array(18))); }
  return { derivar: derivar, sellar: sellar, abrir: abrir, nonce: nonce, llaveValida: llaveValida };
});
