/*
 * contrato.js — Contrato de datos común de la Gran Rifa Navideña · Posada QIORA
 *
 * Lo usan las dos interfaces (registro y tómbola). El backend de Apps Script
 * (Fase 2) replica exactamente las mismas reglas de normalización, códigos y
 * encabezados, de modo que el navegador y el servidor siempre comparan igual.
 *
 * Este archivo NO contiene URLs, IDs de hojas ni credenciales.
 * La URL del Web App de Apps Script se configura aparte, en cada página
 * (window.RIFA_CONFIG.API_URL), y hoy está vacía a propósito.
 */
(function (global) {
  'use strict';

  /* Versión del contrato. Si cambia una regla, sube este número en ambos lados. */
  var VERSION_CONTRATO = 1;

  /* ── Hojas y encabezados VERIFICADOS en el archivo existente
   *    "RIFA POSADA QIORA – REGISTRO Y RESULTADOS" (revisado el 2026-12-03). Columnas "ID de operación" e "ID de ejecución" agregadas en la Fase 2 con aprobación de QIORA.
   *    El backend debe localizar columnas por nombre de encabezado, no por posición. */
  var HOJAS = {
    PARTICIPANTES: ['ID Participante', 'Nombre', 'Apellido paterno', 'Apellido materno',
      'Nombre completo', 'Nombre normalizado', 'Fecha y hora de registro', 'Estado',
      'Número de selección', 'Número de ronda', 'Motivo de eliminación', 'ID de operación'],
    EXCLUIDOS: ['ID', 'Nombre completo', 'Nombre normalizado', 'Motivo de exclusión', 'Fecha de carga'],
    SORTEOS: ['ID del sorteo', 'Número de ronda', 'Nombre del regalo', 'Eliminaciones previas configuradas',
      'Fecha y hora de inicio', 'Fecha y hora de finalización', 'Estado', 'Nombre del ganador',
      'ID del ganador', 'Administrador responsable', 'Plan (confidencial)', 'Selecciones reveladas',
      'Siguiente revelación (ms)', 'Tiempo restante en pausa (ms)', 'ID de ejecución'],
    SELECCIONES: ['ID de selección', 'Número de ronda', 'Orden de aparición', 'ID del participante',
      'Nombre completo', 'Resultado', 'Fecha y hora de selección', 'ID de ejecución'],
    PREMIOS: ['ID del premio', 'Nombre del regalo', 'Descripción', 'Estado', 'Ganador asociado', 'Fecha de entrega'],
    'CONFIGURACIÓN': ['Clave', 'Valor'],
    'AUDITORÍA': ['Fecha', 'Hora', 'Administrador', 'Operación', 'Detalle']
  };

  /* Estados de un participante (columna "Estado" de PARTICIPANTES). */
  var ESTADO_PARTICIPANTE = { PARTICIPANTE: 'PARTICIPANTE', ELIMINADO: 'ELIMINADO', GANADOR: 'GANADOR' };

  /* Resultado de una selección (columna "Resultado" de SELECCIONES). */
  var RESULTADO = { ELIMINADO: 'ELIMINADO', GANADOR: 'GANADOR' };

  /* Valores de "Estado de la posada" en CONFIGURACIÓN (el existente es REGISTRO_ABIERTO). */
  var ESTADO_REGISTRO = { ABIERTO: 'REGISTRO_ABIERTO', CERRADO: 'REGISTRO_CERRADO' };

  /* Acciones que expone el Web App (un solo endpoint, campo "accion"). */
  var ACCIONES = {
    REGISTRAR: 'registrarParticipante',
    ESTADO_REGISTRO: 'obtenerEstadoRegistro',
    PARTICIPANTES: 'obtenerParticipantes',          // administrativa
    EXCLUIDOS: 'obtenerExcluidos',                  // administrativa
    PARA_RIFA: 'obtenerParticipantesParaRifa',      // administrativa
    GUARDAR_RESULTADOS: 'guardarResultadosFinales', // administrativa
    ESTADO_ENVIO: 'consultarEstadoEnvio',           // administrativa
    AUDITORIA: 'registrarAuditoria'                 // administrativa
  };

  /* Códigos de respuesta del backend. Toda respuesta es:
   *   { ok: boolean, codigo: CODIGO, mensaje?: string, datos?: object, idOperacion?: string }
   * "datos" de un registro exitoso: { idParticipante, nombreCompleto, fechaRegistro } — sólo
   * del propio invitado, nunca de otros participantes. */
  var CODIGO = {
    REGISTRADO: 'REGISTRADO',               // escrito ahora
    YA_PROCESADO: 'YA_PROCESADO',           // misma idOperacion ya escrita antes: se devuelve el mismo resultado
    DUPLICADO: 'DUPLICADO',                 // otro registro con el mismo nombre normalizado
    EXCLUIDO: 'EXCLUIDO',
    REGISTRO_CERRADO: 'REGISTRO_CERRADO',
    DATOS_INVALIDOS: 'DATOS_INVALIDOS',
    OCUPADO: 'OCUPADO',                     // no obtuvo el candado: NO se escribió nada, se puede reintentar
    ERROR_SERVIDOR: 'ERROR_SERVIDOR'
  };

  /* Mensajes oficiales para el invitado (textos definidos por QIORA). */
  var MENSAJES = {
    EXITO_TITULO: '¡REGISTRO EXITOSO!',
    EXITO_TEXTO: 'Ya formas parte de la Gran Rifa Navideña de QIORA. ¡Mucha suerte!',
    DUPLICADO: 'Este nombre ya cuenta con un registro en la rifa.',
    EXCLUIDO: 'Lo sentimos, no es posible completar tu registro.',
    CERRADO: 'El registro de participantes ha finalizado. ¡Gracias por participar!'
  };

  /* ── Normalización ────────────────────────────────────────────────────── */

  /* Quita espacios sobrantes (inicio, fin y dobles) y caracteres invisibles. */
  function limpiarEspacios(texto) {
    return String(texto == null ? '' : texto)
      .replace(/[​-‍﻿]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* Clave de comparación: minúsculas, sin acentos ni diéresis (la ñ se conserva),
   * sin signos, espacios simples. Ej.: "  JOSÉ  lópez " → "jose lopez".
   * Coincide con la columna "Nombre normalizado" ya existente. */
  function normalizarClave(texto) {
    return limpiarEspacios(texto)
      .toLowerCase()
      .replace(/ñ/g, '\u0001')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/\u0001/g, 'ñ')
      .replace(/[^a-zñ' -]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  var PARTICULAS = { de: 1, del: 1, la: 1, las: 1, los: 1, y: 1, e: 1 };

  /* Mayúsculas y minúsculas para mostrar: "maría DE la luz" → "María de la Luz".
   * Respeta los acentos tal como el invitado los escribió. */
  function formatoNombre(texto) {
    return limpiarEspacios(texto).toLowerCase().split(' ').map(function (p, i) {
      if (i > 0 && PARTICULAS[p]) return p;
      return p.split('-').map(function (s) { return s.charAt(0).toUpperCase() + s.slice(1); }).join('-');
    }).join(' ');
  }

  /* Valida y prepara los tres campos. Devuelve { ok, errores, datos }. */
  function prepararRegistro(entrada) {
    var campos = {
      nombre: formatoNombre(entrada.nombre),
      apellidoPaterno: formatoNombre(entrada.apellidoPaterno),
      apellidoMaterno: formatoNombre(entrada.apellidoMaterno)
    };
    var errores = {};
    var etiquetas = { nombre: 'tu nombre', apellidoPaterno: 'tu apellido paterno', apellidoMaterno: 'tu apellido materno' };
    Object.keys(campos).forEach(function (k) {
      var clave = normalizarClave(campos[k]);
      if (!clave) errores[k] = 'Escribe ' + etiquetas[k] + '.';
      else if (clave.replace(/[ '-]/g, '').length < 2) errores[k] = 'Revisa ' + etiquetas[k] + '.';
      else if (campos[k].length > 60) errores[k] = 'Es demasiado largo.';
    });
    var nombreCompleto = [campos.nombre, campos.apellidoPaterno, campos.apellidoMaterno].join(' ');
    return {
      ok: Object.keys(errores).length === 0,
      errores: errores,
      datos: {
        nombre: campos.nombre,
        apellidoPaterno: campos.apellidoPaterno,
        apellidoMaterno: campos.apellidoMaterno,
        nombreCompleto: nombreCompleto,
        nombreNormalizado: normalizarClave(nombreCompleto)
      }
    };
  }

  /* ── Identificadores ─────────────────────────────────────────────────── */

  /* Hex aleatorio criptográfico. 12 caracteres = mismo formato que los IDs existentes (P-4D762CEC9E80). */
  function hexAleatorio(n) {
    var bytes = new Uint8Array(Math.ceil(n / 2));
    global.crypto.getRandomValues(bytes);
    return Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); })
      .join('').slice(0, n).toUpperCase();
  }

  /* Prefijos: OP- operación de registro (idempotencia), EJ- ejecución de la rifa,
   * SEL- selección, S- sorteo/ronda. El ID de participante (P-) lo asigna el backend. */
  function nuevoId(prefijo) { return prefijo + '-' + hexAleatorio(12); }

  /* ── Selección aleatoria (aislada para poder moverla al backend) ─────── */

  /* Entero uniforme en [0, n) con crypto.getRandomValues y muestreo por rechazo
   * (sin sesgo de módulo). */
  function enteroAleatorio(n) {
    if (!(n > 0) || n > 0xFFFFFFFF) throw new Error('Rango inválido');
    var limite = Math.floor(0x100000000 / n) * n;
    var buf = new Uint32Array(1);
    do { global.crypto.getRandomValues(buf); } while (buf[0] >= limite);
    return buf[0] % n;
  }

  /* Elige un elemento de la lista de disponibles y lo devuelve junto con la lista sin él.
   * No modifica la lista original. La tómbola (Fase 4) usará esta función. */
  function seleccionarAleatorio(disponibles) {
    if (!disponibles || !disponibles.length) throw new Error('No hay participantes disponibles');
    var i = enteroAleatorio(disponibles.length);
    return { elegido: disponibles[i], restantes: disponibles.slice(0, i).concat(disponibles.slice(i + 1)) };
  }

  global.RifaContrato = Object.freeze({
    VERSION_CONTRATO: VERSION_CONTRATO,
    HOJAS: HOJAS,
    ESTADO_PARTICIPANTE: ESTADO_PARTICIPANTE,
    RESULTADO: RESULTADO,
    ESTADO_REGISTRO: ESTADO_REGISTRO,
    ACCIONES: ACCIONES,
    CODIGO: CODIGO,
    MENSAJES: MENSAJES,
    limpiarEspacios: limpiarEspacios,
    normalizarClave: normalizarClave,
    formatoNombre: formatoNombre,
    prepararRegistro: prepararRegistro,
    nuevoId: nuevoId,
    enteroAleatorio: enteroAleatorio,
    seleccionarAleatorio: seleccionarAleatorio
  });
})(typeof window !== 'undefined' ? window : this);
