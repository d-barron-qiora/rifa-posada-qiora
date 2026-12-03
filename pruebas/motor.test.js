// Pruebas del motor de la tómbola: node pruebas/motor.test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const raiz = path.join(__dirname, '..');
const ctx = { window: { crypto: require('crypto').webcrypto } }; ctx.window.window = ctx.window;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(raiz + '/compartido/contrato.js', 'utf8'), ctx);
vm.runInContext(fs.readFileSync(raiz + '/tombola/motor.js', 'utf8'), ctx);
const M = ctx.window.RifaMotor;
let n = 0; const ok = (c, m) => { assert(c, m); n++; console.log('✓', m); };
const lanza = (f, re, m) => { try { f(); } catch (e) { ok(re.test(e.message), m + ' → «' + e.message + '»'); return; } assert.fail(m + ': no lanzó'); };
const L = 'abcdefghijklmnopqrstuvwxyz', N = ['Ana', 'Luis', 'María', 'José', 'Carmen', 'Jorge', 'Lucía', 'Pedro', 'Sofía', 'Miguel'];
const gente = k => Array.from({ length: k }, (_, i) => ({ id: 'P-' + String(i).padStart(12, '0'), nombreCompleto: N[i % 10] + ' ' + L[Math.floor(i / 10) % 26].toUpperCase() + L[i % 26] + 'ez ' + L[Math.floor(i / 260) % 26] + 'ruz' }));

function jugarRonda(s) {
  const r = M.rondaActual(s);
  while (M.seleccionesDe(s, r.numero).length < r.eliminaciones + 1) {
    s = M.iniciarAnimacion(s); s = M.seleccionar(s);
    ok(M.vistaPublica(s).ultimo === null && !JSON.stringify(M.vistaPublica(s)).includes(s.pendiente.idSeleccion), 'vista pública no delata la selección pendiente') || 0;
    s = M.marcarDetenida(s); s = M.revelar(s);
  }
  return M.finalizarRonda(s);
}
// configuración inválida
lanza(() => M.crear([], gente(5), { modo: 'ensayo' }), /al menos una ronda/, 'sin rondas');
lanza(() => M.crear([{ eliminaciones: 2.5 }], gente(5), {}), /número entero/, 'eliminaciones no enteras');
lanza(() => M.crear([{ eliminaciones: 3 }, { eliminaciones: 3 }], gente(7), {}), /necesitan 8 personas y sólo hay 7/, 'participantes insuficientes');
// duplicados en la lista recibida
let s = M.crear([{ eliminaciones: 0 }], [{ id: 'A', nombreCompleto: 'Ana Pérez' }, { id: 'A', nombreCompleto: 'Otra' }, { id: 'B', nombreCompleto: 'ANA  perez' }, { id: 'C', nombreCompleto: 'Luis Gómez' }], {});
ok(s.participantes.length === 2, 'quita duplicados por ID y por nombre normalizado');
// reglas de orden
s = M.crear([{ eliminaciones: 3 }, { eliminaciones: 5 }, { eliminaciones: 0 }, { eliminaciones: 10 }], gente(230), { modo: 'ensayo' });
ok(M.rondaActual(s).numero === 1 && s.participantes.length === 230, 'INICIAR RIFA carga 230 y arranca la ronda 01');
lanza(() => M.seleccionar(s), /Inicia o reanuda/, 'no selecciona sin animación');
s = M.iniciarAnimacion(s); s = M.pausarAnimacion(s);
lanza(() => M.seleccionar(s), /Inicia o reanuda/, 'no selecciona en pausa');
s = M.reanudarAnimacion(s); s = M.seleccionar(s);
lanza(() => M.revelar(s), /Espera a que la tómbola se detenga/, 'no revela antes de detenerse');
lanza(() => M.iniciarRonda(s), /pendiente de revelar/, 'no inicia otra ronda con selección pendiente');
lanza(() => M.finalizarRifa(s), /pendiente de revelar/, 'no finaliza con selección pendiente');
s = M.marcarDetenida(s); s = M.revelar(s);
ok(s.selecciones[0].resultado === 'ELIMINADO' && s.selecciones[0].orden === 1, 'primera selección = ELIMINADO');
lanza(() => M.finalizarRonda(s), /todavía no tiene ganador/, 'no finaliza ronda incompleta');
lanza(() => M.finalizarRifa(s), /faltan 4 ronda/, 'no finaliza rifa con rondas incompletas');
// completar todas
s = jugarRonda(s);
const r1 = M.seleccionesDe(s, 1);
ok(r1.length === 4 && r1.slice(0, 3).every(x => x.resultado === 'ELIMINADO') && r1[3].resultado === 'GANADOR', 'ronda 01 (3 eliminaciones): la cuarta persona gana');
s = M.iniciarRonda(s); s = jugarRonda(s);
ok(M.seleccionesDe(s, 2)[5].resultado === 'GANADOR' && M.seleccionesDe(s, 2).length === 6, 'ronda 02 (5 eliminaciones): la sexta persona gana');
s = M.iniciarRonda(s); s = jugarRonda(s);
ok(M.seleccionesDe(s, 3).length === 1 && M.seleccionesDe(s, 3)[0].resultado === 'GANADOR', 'ronda 03 (0 eliminaciones): la primera persona gana');
s = M.iniciarRonda(s); s = jugarRonda(s);
lanza(() => M.iniciarRonda(s), /no hay rondas pendientes/, 'no hay ronda 05');
s = M.finalizarRifa(s);
const res = M.resumen(s);
ok(res.totalGanadores === 4 && res.totalEliminados === 18 && res.totalParticipantesIniciales === 230 && res.disponibles === 208, 'resumen: 4 ganadores, 18 eliminados, 208 restantes');
ok(M.verificar(s).length === 0, 'integridad: nadie repetido, nadie seleccionado sigue disponible');
ok(new Set(s.selecciones.map(x => x.idSeleccion)).size === 22 && s.selecciones.every(x => x.idEjecucion === s.idEjecucion), 'IDs de selección únicos y ligados a la ejecución');
ok(JSON.parse(JSON.stringify(s)).idEjecucion === s.idEjecucion, 'el estado se puede guardar y recuperar como JSON');
// 300 rifas completas al azar: nunca hay repetidos
for (let k = 0; k < 300; k++) {
  const rondas = Array.from({ length: 1 + (k % 6) }, (_, i) => ({ eliminaciones: (k * 7 + i * 3) % 9 }));
  let t = M.crear(rondas, gente(230), {});
  for (let i = 0; i < rondas.length; i++) { if (i) t = M.iniciarRonda(t); t = jugarRondaSilenciosa(t); }
  t = M.finalizarRifa(t);
  assert.strictEqual(M.verificar(t).length, 0, M.verificar(t).join("; "));
}
ok(true, '300 rifas simuladas con rondas y eliminaciones distintas: 0 repetidos');
function jugarRondaSilenciosa(s) {
  const r = M.rondaActual(s);
  while (M.seleccionesDe(s, r.numero).length < r.eliminaciones + 1) s = M.revelar(M.marcarDetenida(M.seleccionar(M.iniciarAnimacion(s))));
  return M.finalizarRonda(s);
}
// equidad aproximada: cada persona de 5 sale primero ~20 %
const c = {}; for (let k = 0; k < 20000; k++) { const t = M.seleccionar(M.iniciarAnimacion(M.crear([{ eliminaciones: 0 }], gente(5), {}))); c[t.pendiente.idParticipante] = (c[t.pendiente.idParticipante] || 0) + 1; }
ok(Object.values(c).every(v => v > 3700 && v < 4300), 'selección uniforme: ' + Object.values(c).join(' / ') + ' de 20,000');
console.log('\n' + n + ' comprobaciones superadas');
