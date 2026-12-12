// Evaluador de expresiones seguro (sin eval). Se usa en Node para probar las
// fórmulas y se incrusta tal cual (Function.prototype.toString) en las páginas.
export function wfExpr(src, vars) {
  var s = String(src), i = 0;
  var FN = {
    min: Math.min, max: Math.max, abs: Math.abs, sqrt: Math.sqrt, pow: Math.pow, exp: Math.exp,
    log: Math.log, log10: Math.log10, ln: Math.log, floor: Math.floor, ceil: Math.ceil,
    round: function (x, d) { var f = Math.pow(10, d || 0); return Math.round(x * f) / f; },
    sin: Math.sin, cos: Math.cos, tan: Math.tan,
    if: function (c, a, b) { return c ? a : b; },
    clamp: function (x, a, b) { return Math.min(Math.max(x, a), b); },
  };
  var CONST = { pi: Math.PI, e: Math.E };
  function err(m) { throw new Error(m + ' en posición ' + i); }
  function ws() { while (i < s.length && /\s/.test(s[i])) i++; }
  function peek(t) { ws(); return s.substr(i, t.length) === t; }
  function eat(t) { if (peek(t)) { i += t.length; return true; } return false; }
  function primary() {
    ws();
    if (eat('(')) { var v = ternary(); if (!eat(')')) err('Falta )'); return v; }
    var m = /^(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)/.exec(s.slice(i));
    if (m) { i += m[0].length; return parseFloat(m[0]); }
    m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (m) {
      var name = m[0]; i += name.length;
      if (eat('(')) {
        var args = [];
        if (!peek(')')) { do { args.push(ternary()); } while (eat(',')); }
        if (!eat(')')) err('Falta )');
        if (!Object.prototype.hasOwnProperty.call(FN, name)) err('Función desconocida ' + name);
        return FN[name].apply(null, args);
      }
      if (vars && Object.prototype.hasOwnProperty.call(vars, name)) return Number(vars[name]);
      if (Object.prototype.hasOwnProperty.call(CONST, name)) return CONST[name];
      err('Variable desconocida ' + name);
    }
    err('Expresión inválida');
  }
  function unary() { if (eat('-')) return -unary(); if (eat('+')) return unary(); if (eat('!')) return unary() ? 0 : 1; return power(); }
  function power() { var b = primary(); if (eat('^')) return Math.pow(b, unary()); return b; }
  function mul() {
    var v = unary();
    for (;;) { if (eat('*')) v *= unary(); else if (eat('/')) v /= unary(); else if (eat('%')) v %= unary(); else return v; }
  }
  function add() { var v = mul(); for (;;) { if (eat('+')) v += mul(); else if (eat('-')) v -= mul(); else return v; } }
  function cmp() {
    var v = add();
    for (;;) {
      if (eat('<=')) v = v <= add() ? 1 : 0; else if (eat('>=')) v = v >= add() ? 1 : 0;
      else if (eat('==')) v = v === add() ? 1 : 0; else if (eat('!=')) v = v !== add() ? 1 : 0;
      else if (eat('<')) v = v < add() ? 1 : 0; else if (eat('>')) v = v > add() ? 1 : 0; else return v;
    }
  }
  function and() { var v = cmp(); while (eat('&&')) { var r = cmp(); v = v && r ? 1 : 0; } return v; }
  function or() { var v = and(); while (eat('||')) { var r = and(); v = v || r ? 1 : 0; } return v; }
  function ternary() { var c = or(); if (eat('?')) { var a = ternary(); if (!eat(':')) err('Falta :'); var b = ternary(); return c ? a : b; } return c; }
  var out = ternary(); ws();
  if (i < s.length) err('Símbolo inesperado');
  return out;
}

/** Variables referenciadas por una expresión (para validar specs). */
export function exprIdentifiers(src) {
  const ids = new Set();
  const re = /[A-Za-z_][A-Za-z0-9_]*/g; let m;
  while ((m = re.exec(String(src)))) {
    const after = String(src).slice(m.index + m[0].length).trimStart();
    if (!after.startsWith('(')) ids.add(m[0]);
  }
  return [...ids].filter(x => x !== 'pi' && x !== 'e');
}
