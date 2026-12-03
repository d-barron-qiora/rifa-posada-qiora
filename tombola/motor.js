/*
 * motor.js — Lógica de la tómbola (sin interfaz).
 *
 * Toda la rifa vive en un objeto de estado serializable (JSON). Cada operación
 * recibe el estado, valida las reglas y devuelve un estado NUEVO; si una regla
 * no se cumple lanza un Error con un mensaje en español para el administrador.
 *
 * La selección aleatoria se delega en RifaContrato.seleccionarAleatorio
 * (crypto.getRandomValues), aislada para poder moverla al backend más adelante.
 */
(function (global) {
  'use strict';
  var C = global.RifaContrato;
  var VERSION_ESTADO = 1;

  var ESTADO = { EN_CURSO: 'EN CURSO', FINALIZADA: 'FINALIZADA' };
  var RONDA = { PENDIENTE: 'PENDIENTE', EN_CURSO: 'EN CURSO', COMPLETA: 'COMPLETA' };
  var ANIM = {
    DETENIDA: 'DETENIDA', GIRANDO: 'GIRANDO', PAUSADA: 'PAUSADA',
    DESACELERANDO: 'DESACELERANDO', LISTA: 'LISTA PARA REVELAR'
  };
  var ENVIO = {
    NO_APLICA: 'NO APLICA', PENDIENTE: 'PENDIENTE DE ENVÍO', ENVIANDO: 'ENVIANDO RESULTADOS',
    GUARDADO: 'RESULTADOS GUARDADOS CORRECTAMENTE', ERROR_CONEXION: 'ERROR DE CONEXIÓN',
    ERROR_GUARDAR: 'ERROR AL GUARDAR', REINTENTO: 'REINTENTO DISPONIBLE'
  };
  var MAX_ELIMINACIONES = 100;

  function falla(msg) { throw new Error(msg); }
  function copia(s) { return JSON.parse(JSON.stringify(s)); }
  function dos(n) { return (n < 10 ? '0' : '') + n; }
  function ahora() {
    var d = new Date();
    return d.getFullYear() + '-' + dos(d.getMonth() + 1) + '-' + dos(d.getDate()) + ' ' +
      dos(d.getHours()) + ':' + dos(d.getMinutes()) + ':' + dos(d.getSeconds());
  }
  function evento(s, operacion, detalle) {
    s.eventos.push({ fecha: ahora(), operacion: operacion, detalle: detalle || '' });
  }
  function rondaActual(s) { return s.rondaActual >= 0 ? s.rondas[s.rondaActual] : null; }
  function seleccionesDe(s, numero) { return s.selecciones.filter(function (x) { return x.ronda === numero; }); }
  function totalNecesario(rondas) { return rondas.reduce(function (a, r) { return a + r.eliminaciones + 1; }, 0); }

  /** Valida la configuración de rondas: [{eliminaciones}] → [{numero, eliminaciones}] */
  function normalizarRondas(config) {
    if (!Array.isArray(config) || !config.length) falla('Configura al menos una ronda.');
    return config.map(function (r, i) {
      var e = Number(r.eliminaciones);
      if (!Number.isInteger(e) || e < 0 || e > MAX_ELIMINACIONES) {
        falla('Ronda ' + dos(i + 1) + ': la cantidad de personas a eliminar debe ser un número entero entre 0 y ' + MAX_ELIMINACIONES + '.');
      }
      return { numero: i + 1, eliminaciones: e };
    });
  }

  /**
   * INICIAR RIFA. Recibe la lista que devolvió el servidor y la congela en memoria.
   * @param {Array<{eliminaciones:number}>} config
   * @param {Array<{id:string, nombreCompleto:string}>} participantes
   * @param {{modo:'real'|'ensayo', huellaLista?:string, cargadoEn?:string}} meta
   */
  function crear(config, participantes, meta) {
    var rondas = normalizarRondas(config);
    // Validar y quitar duplicados (por ID y por nombre normalizado), por si acaso.
    var ids = {}, nombres = {}, lista = [], descartados = 0;
    (participantes || []).forEach(function (p) {
      var id = String(p && p.id || '').trim();
      var nombre = C.limpiarEspacios(p && p.nombreCompleto);
      var k = C.normalizarClave(nombre);
      if (!id || !k || ids[id] || nombres[k]) { descartados++; return; }
      ids[id] = nombres[k] = true;
      lista.push({ id: id, nombreCompleto: nombre });
    });
    if (!lista.length) falla('No hay participantes elegibles. No se puede iniciar la rifa.');
    var necesarios = totalNecesario(rondas);
    if (necesarios > lista.length) {
      falla('Las rondas configuradas necesitan ' + necesarios + ' personas y sólo hay ' + lista.length +
        ' participantes disponibles. Reduce las eliminaciones o el número de rondas.');
    }
    var s = {
      version: VERSION_ESTADO,
      idEjecucion: C.nuevoId('EJ'),
      modo: meta && meta.modo === 'real' ? 'real' : 'ensayo',
      estado: ESTADO.EN_CURSO,
      inicio: ahora(), fin: null,
      huellaLista: (meta && meta.huellaLista) || '',
      participantes: lista,
      disponibles: lista.map(function (p) { return p.id; }),
      rondas: rondas.map(function (r) { return { numero: r.numero, eliminaciones: r.eliminaciones, estado: RONDA.PENDIENTE, inicio: null, fin: null }; }),
      rondaActual: -1,
      selecciones: [],
      pendiente: null,
      animacion: ANIM.DETENIDA,
      envio: { estado: ENVIO.NO_APLICA, intentos: 0, ultimoError: '' },
      eventos: []
    };
    evento(s, 'Inicio de la rifa', s.idEjecucion + ' · modo ' + s.modo);
    evento(s, 'Participantes cargados', lista.length + ' elegibles' + (descartados ? ' · ' + descartados + ' descartados en el navegador' : ''));
    return iniciarRonda(s);
  }

  function nombreDe(s, id) {
    for (var i = 0; i < s.participantes.length; i++) if (s.participantes[i].id === id) return s.participantes[i].nombreCompleto;
    return '';
  }

  /** Inicia la siguiente ronda pendiente. */
  function iniciarRonda(s0) {
    var s = copia(s0);
    if (s.estado !== ESTADO.EN_CURSO) falla('La rifa no está en curso.');
    if (s.pendiente) falla('Hay una selección pendiente de revelar.');
    var actual = rondaActual(s);
    if (actual && actual.estado !== RONDA.COMPLETA) falla('Finaliza la ronda ' + dos(actual.numero) + ' antes de iniciar la siguiente.');
    var sig = s.rondaActual + 1;
    if (sig >= s.rondas.length) falla('Ya no hay rondas pendientes. Puedes finalizar la rifa.');
    var r = s.rondas[sig];
    if (s.disponibles.length < r.eliminaciones + 1) {
      falla('La ronda ' + dos(r.numero) + ' necesita ' + (r.eliminaciones + 1) + ' participantes y sólo quedan ' + s.disponibles.length + '.');
    }
    s.rondaActual = sig;
    r.estado = RONDA.EN_CURSO;
    r.inicio = ahora();
    s.animacion = ANIM.DETENIDA;
    evento(s, 'Inicio de ronda', 'Ronda ' + dos(r.numero) + ' · ' + r.eliminaciones + ' eliminaciones configuradas');
    return s;
  }

  function exigirRondaEnCurso(s) {
    var r = rondaActual(s);
    if (s.estado !== ESTADO.EN_CURSO || !r || r.estado !== RONDA.EN_CURSO) falla('No hay una ronda en curso.');
    return r;
  }

  function iniciarAnimacion(s0) {
    var s = copia(s0), r = exigirRondaEnCurso(s);
    if (s.pendiente) falla('Primero revela el resultado pendiente.');
    if (seleccionesDe(s, r.numero).length >= r.eliminaciones + 1) falla('La ronda ya tiene ganador. Finalízala.');
    if (s.animacion !== ANIM.DETENIDA) falla('La animación ya está en marcha.');
    s.animacion = ANIM.GIRANDO;
    return s;
  }
  function pausarAnimacion(s0) {
    var s = copia(s0);
    if (s.animacion !== ANIM.GIRANDO) falla('La animación no está girando.');
    s.animacion = ANIM.PAUSADA;
    return s;
  }
  function reanudarAnimacion(s0) {
    var s = copia(s0);
    if (s.animacion !== ANIM.PAUSADA) falla('La animación no está en pausa.');
    s.animacion = ANIM.GIRANDO;
    return s;
  }

  /** REALIZAR SELECCIÓN: elige al azar, pero el resultado queda oculto hasta revelar. */
  function seleccionar(s0) {
    var s = copia(s0), r = exigirRondaEnCurso(s);
    if (s.pendiente) falla('Ya hay una selección pendiente de revelar.');
    if (s.animacion !== ANIM.GIRANDO) falla('Inicia o reanuda la animación antes de seleccionar.');
    var hechas = seleccionesDe(s, r.numero).length;
    if (hechas >= r.eliminaciones + 1) falla('La ronda ya tiene ganador.');
    if (!s.disponibles.length) falla('No quedan participantes disponibles.');
    var res = C.seleccionarAleatorio(s.disponibles);
    var orden = hechas + 1;
    s.pendiente = {
      idSeleccion: C.nuevoId('SEL'),
      idParticipante: res.elegido,
      nombreCompleto: nombreDe(s, res.elegido),
      ronda: r.numero,
      orden: orden,
      resultado: orden <= r.eliminaciones ? C.RESULTADO.ELIMINADO : C.RESULTADO.GANADOR
    };
    s.disponibles = res.restantes; // sale de la tómbola desde ya: no puede volver a salir
    s.animacion = ANIM.DESACELERANDO;
    evento(s, 'Selección realizada', 'Ronda ' + dos(r.numero) + ' · selección ' + orden + ' (oculta hasta revelar)');
    return s;
  }

  /** La pantalla terminó de frenar. */
  function marcarDetenida(s0) {
    var s = copia(s0);
    if (s.animacion !== ANIM.DESACELERANDO) return s;
    s.animacion = ANIM.LISTA;
    return s;
  }

  /** REVELAR RESULTADO (autorizado por el administrador). */
  function revelar(s0) {
    var s = copia(s0);
    exigirRondaEnCurso(s);
    if (!s.pendiente) falla('No hay ninguna selección pendiente.');
    if (s.animacion !== ANIM.LISTA) falla('Espera a que la tómbola se detenga.');
    var p = s.pendiente;
    s.selecciones.push({
      idSeleccion: p.idSeleccion, idParticipante: p.idParticipante, nombreCompleto: p.nombreCompleto,
      ronda: p.ronda, orden: p.orden, resultado: p.resultado, fechaHora: ahora(), idEjecucion: s.idEjecucion
    });
    s.pendiente = null;
    s.animacion = ANIM.DETENIDA;
    evento(s, p.resultado === C.RESULTADO.GANADOR ? 'Ganador' : 'Eliminación',
      'Ronda ' + dos(p.ronda) + ' · selección ' + p.orden + ' · ' + p.nombreCompleto + ' (' + p.idParticipante + ')');
    return s;
  }

  function finalizarRonda(s0) {
    var s = copia(s0), r = exigirRondaEnCurso(s);
    if (s.pendiente) falla('Hay una selección pendiente de revelar.');
    if (seleccionesDe(s, r.numero).length < r.eliminaciones + 1) falla('La ronda ' + dos(r.numero) + ' todavía no tiene ganador.');
    r.estado = RONDA.COMPLETA;
    r.fin = ahora();
    s.animacion = ANIM.DETENIDA;
    evento(s, 'Fin de ronda', 'Ronda ' + dos(r.numero));
    return s;
  }

  function finalizarRifa(s0) {
    var s = copia(s0);
    if (s.estado !== ESTADO.EN_CURSO) falla('La rifa no está en curso.');
    if (s.pendiente) falla('Hay una selección pendiente de revelar.');
    var incompletas = s.rondas.filter(function (r) { return r.estado !== RONDA.COMPLETA; });
    if (incompletas.length) falla('No se puede finalizar: faltan ' + incompletas.length + ' ronda(s) por completar.');
    s.estado = ESTADO.FINALIZADA;
    s.fin = ahora();
    s.envio.estado = s.modo === 'real' ? ENVIO.PENDIENTE : ENVIO.NO_APLICA;
    evento(s, 'Fin de la rifa', s.selecciones.length + ' selecciones · ' + s.rondas.length + ' rondas');
    return s;
  }

  /** Resumen de la ejecución (sin premios). */
  function resumen(s) {
    var gan = s.selecciones.filter(function (x) { return x.resultado === C.RESULTADO.GANADOR; }).length;
    return {
      idEjecucion: s.idEjecucion, fechaEjecucion: s.inicio, totalParticipantesIniciales: s.participantes.length,
      totalEliminados: s.selecciones.length - gan, totalGanadores: gan,
      totalRondas: s.rondas.length, rondasCompletas: s.rondas.filter(function (r) { return r.estado === RONDA.COMPLETA; }).length,
      disponibles: s.disponibles.length, fechaFinalizacion: s.fin
    };
  }

  /** Paquete único para guardarResultadosFinales (Fase 6). */
  function paquete(s) {
    return { idEjecucion: s.idEjecucion, huellaLista: s.huellaLista, resumen: resumen(s), selecciones: s.selecciones, rondas: s.rondas, eventos: s.eventos };
  }

  /**
   * Lo único que ve la pantalla de proyección. Nunca incluye la selección pendiente.
   * @param {number} muestra cantidad de nombres para el carrete
   */
  function vistaPublica(s, muestra) {
    var r = rondaActual(s);
    var ultimo = s.selecciones.length ? s.selecciones[s.selecciones.length - 1] : null;
    var nombres = s.disponibles.map(function (id) { return nombreDe(s, id); });
    if (s.pendiente) nombres.push(s.pendiente.nombreCompleto); // sigue en el carrete hasta revelar, para no delatarlo
    return {
      modo: s.modo, estado: s.estado, animacion: s.animacion,
      ronda: r ? r.numero : 0, totalRondas: s.rondas.length,
      eliminaciones: r ? r.eliminaciones : 0,
      seleccion: r ? seleccionesDe(s, r.numero).length + (s.pendiente ? 1 : 0) : 0,
      seleccionesRonda: r ? r.eliminaciones + 1 : 0,
      disponibles: s.disponibles.length + (s.pendiente ? 1 : 0),
      nombres: barajar(nombres).slice(0, muestra || 60),
      ultimo: ultimo && r && ultimo.ronda === r.numero && !s.pendiente && s.animacion === ANIM.DETENIDA
        ? { nombreCompleto: ultimo.nombreCompleto, resultado: ultimo.resultado, orden: ultimo.orden, idSeleccion: ultimo.idSeleccion }
        : null
    };
  }
  function barajar(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = C.enteroAleatorio(i + 1); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }

  /** Revisión de integridad: nadie repetido, ganadores y eliminados fuera de la tómbola. */
  function verificar(s) {
    var vistos = {}, errores = [];
    s.selecciones.forEach(function (x) {
      if (vistos[x.idParticipante]) errores.push('Participante repetido: ' + x.idParticipante);
      vistos[x.idParticipante] = true;
      if (s.disponibles.indexOf(x.idParticipante) !== -1) errores.push('Seleccionado sigue disponible: ' + x.idParticipante);
    });
    s.rondas.forEach(function (r) {
      var sel = seleccionesDe(s, r.numero);
      if (r.estado === RONDA.COMPLETA) {
        if (sel.length !== r.eliminaciones + 1) errores.push('Ronda ' + r.numero + ' con ' + sel.length + ' selecciones');
        sel.forEach(function (x) {
          var esperado = x.orden <= r.eliminaciones ? C.RESULTADO.ELIMINADO : C.RESULTADO.GANADOR;
          if (x.resultado !== esperado) errores.push('Resultado incorrecto en ronda ' + r.numero + ' orden ' + x.orden);
        });
      }
    });
    if (s.selecciones.length + s.disponibles.length + (s.pendiente ? 1 : 0) !== s.participantes.length) errores.push('El total de participantes no cuadra');
    return errores;
  }

  global.RifaMotor = Object.freeze({
    VERSION_ESTADO: VERSION_ESTADO, ESTADO: ESTADO, RONDA: RONDA, ANIM: ANIM, ENVIO: ENVIO,
    normalizarRondas: normalizarRondas, totalNecesario: totalNecesario,
    crear: crear, iniciarRonda: iniciarRonda, iniciarAnimacion: iniciarAnimacion,
    pausarAnimacion: pausarAnimacion, reanudarAnimacion: reanudarAnimacion,
    seleccionar: seleccionar, marcarDetenida: marcarDetenida, revelar: revelar,
    finalizarRonda: finalizarRonda, finalizarRifa: finalizarRifa,
    resumen: resumen, paquete: paquete, vistaPublica: vistaPublica, verificar: verificar,
    rondaActual: rondaActual, seleccionesDe: seleccionesDe, ahora: ahora
  });
})(typeof window !== 'undefined' ? window : this);
