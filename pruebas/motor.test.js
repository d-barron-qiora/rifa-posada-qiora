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

// Juega una ronda completa con e eliminaciones (sorteos libres).
function jugarRonda(s, e) {
  s = M.iniciarAnimacion(s, e);
  const r = M.rondaActual(s);
  for (;;) {
    s = M.seleccionar(s);
    ok(M.vistaPublica(s).ultimo === null && !JSON.stringify(M.vistaPublica(s)).includes(s.pendiente.idSeleccion), 'vista pública no delata la selección pendiente') || 0;
    s = M.revelar(M.marcarDetenida(s));
    if (M.rondaActual(s).estado === 'COMPLETA') return s;
    s = M.iniciarAnimacion(s); // sin número: conserva el de la ronda
  }
}
function jugarSilencio(s, e) {
  s = M.iniciarAnimacion(s, e);
  for (;;) { s = M.revelar(M.marcarDetenida(M.seleccionar(s))); if (M.rondaActual(s).estado === 'COMPLETA') return s; s = M.iniciarAnimacion(s); }
}
// duplicados en la lista recibida
let s = M.crear([{ id: 'A', nombreCompleto: 'Ana Pérez' }, { id: 'A', nombreCompleto: 'Otra' }, { id: 'B', nombreCompleto: 'ANA  perez' }, { id: 'C', nombreCompleto: 'Luis Gómez' }], {});
ok(s.participantes.length === 2, 'quita duplicados por ID y por nombre normalizado');
lanza(() => M.crear([], {}), /No hay participantes/, 'sin participantes no inicia');
// arranque sin rondas configuradas
s = M.crear(gente(230), { modo: 'ensayo' });
ok(s.rondas.length === 0 && s.participantes.length === 230 && M.rondaActual(s) === null, 'INICIAR RIFA carga 230 sin configurar rondas');
lanza(() => M.seleccionar(s), /No hay una ronda en curso/, 'no selecciona sin ronda');
lanza(() => M.iniciarAnimacion(s), /número entero/, 'la primera animación exige el número de eliminaciones');
lanza(() => M.iniciarAnimacion(s, 2.5), /número entero/, 'eliminaciones no enteras');
lanza(() => M.iniciarAnimacion(s, -1), /número entero/, 'eliminaciones negativas');
lanza(() => M.iniciarAnimacion(s, 101), /número entero/, 'más de 100 eliminaciones');
lanza(() => M.iniciarAnimacion(M.crear(gente(3), {}), 3), /se necesitan 4 participantes más y sólo quedan 3/, 'no alcanzan los participantes');
s = M.iniciarAnimacion(s, 3);
ok(M.rondaActual(s).numero === 1 && M.rondaActual(s).eliminaciones === 3 && s.rondas.length === 1, 'iniciar animación crea la ronda 01 con 3 eliminaciones');
s = M.pausarAnimacion(s);
lanza(() => M.seleccionar(s), /Inicia o reanuda/, 'no selecciona en pausa');
s = M.reanudarAnimacion(s); s = M.seleccionar(s);
lanza(() => M.revelar(s), /Espera a que la tómbola se detenga/, 'no revela antes de detenerse');
lanza(() => M.iniciarAnimacion(s, 3), /revela el resultado pendiente/, 'no inicia animación con selección pendiente');
lanza(() => M.finalizarRifa(s), /pendiente de revelar/, 'no finaliza con selección pendiente');
s = M.revelar(M.marcarDetenida(s));
ok(s.selecciones[0].resultado === 'ELIMINADO' && s.selecciones[0].orden === 1, 'primera selección = ELIMINADO');
lanza(() => M.finalizarRifa(s), /todavía no tiene ganador/, 'no finaliza la rifa con una ronda sin ganador');
lanza(() => M.iniciarAnimacion(s, 0), /ya se eliminó 1 persona/, 'no baja las eliminaciones por debajo de las ya hechas');
s = M.iniciarAnimacion(s, 1);
ok(M.rondaActual(s).eliminaciones === 1 && s.rondas.length === 1, 'ajuste en la misma ronda: de 3 a 1 eliminación');
s = M.revelar(M.marcarDetenida(M.seleccionar(s)));
let r1 = M.seleccionesDe(s, 1);
ok(r1.length === 2 && r1[1].resultado === 'GANADOR' && M.rondaActual(s).estado === 'COMPLETA', 'tras el ajuste la segunda persona gana y la ronda se cierra sola');
ok(M.vistaPublica(s).ultimo && M.vistaPublica(s).ultimo.resultado === 'GANADOR', 'la proyección muestra al ganador al cerrar la ronda');
// rondas siguientes, cada una con su número
s = jugarRonda(s, 5);
ok(M.seleccionesDe(s, 2).length === 6 && M.seleccionesDe(s, 2)[5].resultado === 'GANADOR', 'ronda 02 (5 eliminaciones): la sexta persona gana');
s = jugarRonda(s, 0);
ok(M.seleccionesDe(s, 3).length === 1 && M.seleccionesDe(s, 3)[0].resultado === 'GANADOR', 'ronda 03 (0 eliminaciones): la primera persona gana');
s = M.finalizarRifa(s);
lanza(() => M.iniciarAnimacion(s, 1), /no está en curso/, 'no hay más rondas tras finalizar');
const res = M.resumen(s);
ok(res.totalGanadores === 3 && res.totalEliminados === 6 && res.totalRondas === 3 && res.disponibles === 221, 'resumen: 3 ganadores, 6 eliminados, 221 restantes');
ok(M.verificar(s).length === 0, 'integridad: nadie repetido, nadie seleccionado sigue disponible');
ok(new Set(s.selecciones.map(x => x.idSeleccion)).size === 9 && s.selecciones.every(x => x.idEjecucion === s.idEjecucion), 'IDs de selección únicos y ligados a la ejecución');
ok(JSON.parse(JSON.stringify(s)).idEjecucion === s.idEjecucion, 'el estado se puede guardar y recuperar como JSON');
// más de 50 rondas: se puede seguir hasta agotar participantes
let t = M.crear(gente(230), {});
for (let i = 0; i < 60; i++) t = jugarSilencio(t, i % 3);
ok(t.rondas.length === 60 && M.resumen(t).totalGanadores === 60 && M.verificar(t).length === 0, '60 rondas libres: 60 ganadores, 0 repetidos');
while (t.disponibles.length) t = jugarSilencio(t, Math.min(4, t.disponibles.length - 1));
ok(t.disponibles.length === 0 && M.verificar(t).length === 0, 'se puede seguir hasta agotar a los 230 participantes');
lanza(() => M.iniciarAnimacion(t, 0), /Ya no quedan participantes/, 'sin participantes no inicia otra ronda');
t = M.finalizarRifa(t);
ok(t.estado === 'FINALIZADA', 'finaliza cuando el administrador decide');
// 300 rifas al azar: nunca hay repetidos
for (let k = 0; k < 300; k++) {
  let u = M.crear(gente(230), {});
  const n = 1 + (k % 60);
  for (let i = 0; i < n && u.disponibles.length; i++) u = jugarSilencio(u, Math.min((k * 7 + i * 3) % 9, u.disponibles.length - 1));
  u = M.finalizarRifa(u);
  assert.strictEqual(M.verificar(u).length, 0, M.verificar(u).join('; '));
}
ok(true, '300 rifas simuladas (1 a 60 rondas, eliminaciones distintas): 0 repetidos');
// equidad aproximada: cada persona de 5 sale primero ~20 %
const c = {}; for (let k = 0; k < 20000; k++) { const x = M.seleccionar(M.iniciarAnimacion(M.crear(gente(5), {}), 0)); c[x.pendiente.idParticipante] = (c[x.pendiente.idParticipante] || 0) + 1; }
ok(Object.values(c).every(v => v > 3700 && v < 4300), 'selección uniforme: ' + Object.values(c).join(' / ') + ' de 20,000');
console.log('\n' + n + ' comprobaciones superadas');
