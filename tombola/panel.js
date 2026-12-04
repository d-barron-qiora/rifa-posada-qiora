/*
 * panel.js — Interfaz del administrador. Toda regla de la rifa está en motor.js;
 * aquí sólo se llama al backend, se guarda el respaldo local y se pinta la pantalla.
 *
 * Reglas de comunicación:
 *  - Al iniciar la rifa se hace UNA consulta (obtenerParticipantesParaRifa).
 *  - Durante las rondas no se consulta Google Sheets ni se hace polling.
 *  - La proyección (otra ventana o la vista previa) recibe sólo vistaPublica(),
 *    que nunca contiene el resultado antes de revelarlo.
 */
{
  const C = window.RifaContrato, M = window.RifaMotor, CFG = window.RIFA_CONFIG;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dos = n => String(n).padStart(2, '0');
  const LS = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  const SS = {
    get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del(k) { try { sessionStorage.removeItem(k); } catch (e) {} }
  };

  let modo = null;           // 'real' | 'ensayo'
  let sesion = SS.get('rifa.sesion');
  let rifa = null;           // estado del motor
  let resumen = null;        // cifras del servidor antes de iniciar
  let ficticios = null;
  let elimContexto = '';     // para no pisar lo que escribe el administrador
  const claveRifa = () => 'rifa.ejecucion.' + modo;

  /* ── Backend ─────────────────────────────────────────────────────── */
  function conexion(estado, texto) {
    const c = $('c-con'); c.className = 'chip ' + (estado || '');
    c.innerHTML = '<i></i>Conexión: ' + esc(texto);
  }
  async function api(accion, extra) {
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), CFG.TIEMPO_ESPERA_MS);
    conexion('', 'consultando…');
    try {
      const r = await fetch(CFG.API_URL, { method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ accion, version: C.VERSION_CONTRATO, token: sesion && sesion.token }, extra || {})) });
      const j = await r.json();
      conexion('ok', 'en línea');
      if (j.codigo === 'NO_AUTORIZADO' && accion !== 'iniciarSesion' && accion !== 'publicarVista') { cerrarLocal('La sesión expiró. Inicia sesión de nuevo.'); }
      return j;
    } catch (e) {
      conexion('mal', 'sin respuesta');
      throw new Error(e.name === 'AbortError' ? 'El servidor tardó demasiado en responder.' : 'No hay conexión con el servidor.');
    } finally { clearTimeout(t); }
  }

  /* ── Proyección ──────────────────────────────────────────────────── */
  const canal = new BroadcastChannel('rifa-posada-qiora');
  canal.onmessage = ev => {
    const m = ev.data || {};
    if (m.tipo === 'hola') difundir();
    if (m.tipo === 'detenida' && rifa && rifa.animacion === M.ANIM.DESACELERANDO) aplicar(M.marcarDetenida);
    if (m.tipo === 'accion') accionRemota();
  };
  /* Acción principal que la ventana de proyección puede pedir con su botón (mismo navegador). */
  function accionActual() {
    if (!modo) return null;
    if (!rifa) return { txt: 'INICIAR RIFA', ok: !$('b-iniciar').disabled };
    if (rifa.estado !== M.ESTADO.EN_CURSO) return null;
    const s = siguiente();
    return s ? { txt: s.txt, ok: !!s.op } : null;
  }
  function accionRemota() {
    if (!modo) return;
    if (!rifa) { if (!$('b-iniciar').disabled) $('b-iniciar').click(); return; }
    const s = rifa.estado === M.ESTADO.EN_CURSO ? siguiente() : null;
    if (s && s.op) aplicar(s.op);
  }
  function difundir() { canal.postMessage({ tipo: 'estado', vista: rifa ? M.vistaPublica(rifa, 80) : null, accion: accionActual() }); }
  $('b-proy').onclick = () => { window.open('proyeccion.html', 'proyeccion-rifa', 'popup,width=1280,height=720'); };

  /* ── Sesión ──────────────────────────────────────────────────────── */
  $('f-login').onsubmit = async ev => {
    ev.preventDefault();
    const e = $('e-login'); e.hidden = true; $('b-login').disabled = true; $('b-login').textContent = 'VERIFICANDO…';
    try {
      const r = await api('iniciarSesion', { usuario: $('usuario').value.trim(), contrasena: $('contrasena').value });
      if (!r.ok) throw new Error(r.mensaje || 'No se pudo iniciar sesión.');
      sesion = { token: r.datos.token, usuario: r.datos.usuario }; SS.set('rifa.sesion', sesion);
      $('contrasena').value = '';
      entrar('real');
    } catch (err) { e.textContent = err.message; e.hidden = false; }
    finally { $('b-login').disabled = false; $('b-login').textContent = 'ENTRAR'; }
  };
  $('b-ensayo').onclick = () => entrar('ensayo');
  $('salir').onclick = async () => {
    if (modo === 'real' && sesion) { try { await api('cerrarSesion'); } catch (e) {} }
    cerrarLocal('');
  };
  function cerrarLocal(msg) {
    SS.del('rifa.sesion'); sesion = null; modo = null; rifa = null;
    $('v-panel').hidden = true; $('v-login').hidden = false; $('salir').hidden = true; $('c-usr').hidden = true; $('c-ensayo').hidden = true;
    if (msg) { $('e-login').textContent = msg; $('e-login').hidden = false; }
    difundir();
  }

  function entrar(m) {
    modo = m;
    $('v-login').hidden = true; $('v-panel').hidden = false; $('salir').hidden = false;
    $('c-usr').hidden = false; $('c-usr').textContent = m === 'real' ? sesion.usuario : 'ensayo';
    $('c-ensayo').hidden = $('a-ensayo').hidden = m !== 'ensayo';
    rifa = LS.get(claveRifa());
    const rec = $('a-recuperar');
    if (rifa && rifa.version === M.VERSION_ESTADO) {
      rec.hidden = false;
      rec.textContent = 'Se recuperó la rifa ' + rifa.idEjecucion + ' guardada en este equipo (' + rifa.estado.toLowerCase() + ').';
    } else { rifa = null; rec.hidden = true; }
    if (m === 'ensayo') {
      ficticios = ficticios || generarFicticios(230);
      resumen = { registrados: ficticios.length, participantes: ficticios.length, eliminados: 0, ganadores: 0, estadoRegistro: 'ENSAYO' };
      conexion('', 'no se usa en ensayo');
    } else { actualizarCifras(); }
    pintar(); difundir();
    publicarVista(); // rifa recuperada: los teléfonos ven el estado actual sin esperar a la siguiente revelación
  }

  async function actualizarCifras() {
    if (modo !== 'real') return;
    try { const r = await api('obtenerResumen'); if (r.ok) { resumen = r.datos; pintar(); } } catch (e) { pintar(); }
  }
  $('b-act').onclick = actualizarCifras;

  $('b-regest').onclick = async () => {
    if (modo !== 'real' || !resumen) return;
    const nuevo = resumen.estadoRegistro === 'REGISTRO_ABIERTO' ? 'REGISTRO_CERRADO' : 'REGISTRO_ABIERTO';
    const b = $('b-regest');
    if (b.dataset.confirmar !== '1') { b.dataset.confirmar = '1'; b.textContent = nuevo === 'REGISTRO_CERRADO' ? 'Confirmar: cerrar registro' : 'Confirmar: abrir registro'; setTimeout(() => { b.dataset.confirmar = ''; pintar(); }, 4000); return; }
    b.dataset.confirmar = '';
    try { const r = await api('cambiarEstadoRegistro', { estado: nuevo }); if (r.ok) resumen.estadoRegistro = r.datos.estado; } catch (e) {}
    pintar();
  };

  /* ── Consultas ───────────────────────────────────────────────────── */
  function dialogo(titulo, html) { $('dlg-t').textContent = titulo; $('dlg-c').innerHTML = html; $('dlg').showModal(); }
  $('dlg-x').onclick = () => $('dlg').close();
  $('b-part').onclick = async () => {
    try {
      const lista = modo === 'ensayo' ? ficticios.map(p => ({ id: p.id, nombreCompleto: p.nombreCompleto, fechaRegistro: '—', estado: 'PARTICIPANTE' }))
        : await api('obtenerParticipantes').then(r => { if (!r.ok) throw new Error(r.mensaje); return r.datos.participantes; });
      dialogo(`Participantes registrados (${lista.length})`, lista.length ? '<table class="hist"><thead><tr><th>Folio</th><th>Nombre</th><th>Registro</th><th>Estado</th></tr></thead><tbody>' +
        lista.map(p => `<tr><td class="n">${esc(p.id)}</td><td>${esc(p.nombreCompleto)}</td><td class="n">${esc(p.fechaRegistro)}</td><td>${esc(p.estado)}</td></tr>`).join('') + '</tbody></table>' : '<p class="vacio">No hay participantes registrados.</p>');
    } catch (e) { mostrarError('e-config', e.message); }
  };
  $('b-excl').onclick = async () => {
    try {
      const lista = modo === 'ensayo' ? [] : await api('obtenerExcluidos').then(r => { if (!r.ok) throw new Error(r.mensaje); return r.datos.excluidos; });
      dialogo(`Personas excluidas (${lista.length})`, lista.length ? '<table class="hist"><thead><tr><th>ID</th><th>Nombre</th><th>Motivo</th></tr></thead><tbody>' +
        lista.map(p => `<tr><td class="n">${esc(p.id)}</td><td>${esc(p.nombreCompleto)}</td><td>${esc(p.motivo)}</td></tr>`).join('') + '</tbody></table>' : '<p class="vacio">No hay personas excluidas.</p>');
    } catch (e) { mostrarError('e-config', e.message); }
  };

  /* ── Antes de iniciar ────────────────────────────────────────────── */
  function pintarCalc() {
    const disp = resumen ? resumen.participantes : null;
    $('calc').textContent = disp != null ? `Hay ${disp} participantes disponibles para la tómbola.` : '';
  }

  /* ── INICIAR RIFA: única consulta de participantes ───────────────── */
  $('b-iniciar').onclick = async () => {
    const b = $('b-iniciar'); $('e-config').hidden = true;
    b.disabled = true; b.textContent = 'CARGANDO PARTICIPANTES…'; difundir();
    try {
      let lista, meta = { modo };
      if (modo === 'real') {
        const r = await api('obtenerParticipantesParaRifa');
        if (!r.ok) throw new Error(r.mensaje || 'El servidor no entregó la lista de participantes.');
        lista = r.datos.participantes; meta.huellaLista = r.datos.huellaLista;
      } else { lista = ficticios; }
      rifa = M.crear(lista, meta);
      guardar(); pintar(); difundir();
      publicarVista();
    } catch (e) {
      mostrarError('e-config', e.message + ' La rifa no se inició; puedes reintentar.');
    } finally { b.disabled = false; b.textContent = 'INICIAR RIFA'; difundir(); }
  };

  /* ── Acciones de la tómbola ──────────────────────────────────────── */
  /* Vista para los teléfonos de los invitados: se publica sólo en momentos clave
     (inicio, cada revelación, fin de ronda, fin de rifa). Nunca lleva lo no revelado.
     Va a CacheService, no a Google Sheets. Si falla, la rifa sigue igual. */
  const PUBLICAR = new Set([M.revelar, M.finalizarRifa]);
  async function publicarVista() {
    if (modo !== 'real' || !rifa || !sesion) return;
    const r = M.rondaActual(rifa);
    const vista = {
      idEjecucion: rifa.idEjecucion, estado: rifa.estado,
      ronda: r ? r.numero : 0, totalRondas: rifa.rondas.length, eliminaciones: r ? r.eliminaciones : 0,
      seleccion: r ? M.seleccionesDe(rifa, r.numero).length : 0, seleccionesRonda: r ? r.eliminaciones + 1 : 0,
      disponibles: rifa.disponibles.length + (rifa.pendiente ? 1 : 0),
      resultados: rifa.selecciones.map(x => ({ ronda: x.ronda, orden: x.orden, nombreCompleto: x.nombreCompleto, resultado: x.resultado }))
    };
    try { await api('publicarVista', { vista }); } catch (e) { /* la proyección y la rifa no dependen de esto */ }
  }

  let respaldoFreno = null;
  function aplicar(op) {
    $('e-ronda').hidden = true;
    try {
      const rondasAntes = rifa.rondas.length;
      rifa = op(rifa);
      guardar(); pintar(); difundir();
      if (PUBLICAR.has(op) || rifa.rondas.length > rondasAntes) publicarVista(); // también al abrir cada ronda
      /* Revelación automática: en cuanto la tómbola se detiene, se revela el resultado.
         (El botón Revelar resultado queda como respaldo si algo lo interrumpe.) */
      if (op === M.marcarDetenida && rifa.animacion === M.ANIM.LISTA) setTimeout(() => {
        if (rifa && rifa.animacion === M.ANIM.LISTA && rifa.pendiente) aplicar(M.revelar);
      }, 250);
      if (rifa.animacion === M.ANIM.DESACELERANDO) {
        clearTimeout(respaldoFreno); // si ninguna pantalla responde, se marca detenida a los 7 s
        respaldoFreno = setTimeout(() => { if (rifa && rifa.animacion === M.ANIM.DESACELERANDO) aplicar(M.marcarDetenida); }, 7000);
      }
    } catch (e) { mostrarError('e-ronda', e.message); }
  }
  /* Eliminaciones: se leen del campo en el momento de iniciar la animación. */
  const leerElim = () => { const v = $('n-elim').value.trim(); return v === '' ? '' : Number(v); };
  const animar = s => {
    const e = leerElim(), t = M.iniciarAnimacion(s, e);
    LS.set('rifa.elim', e); // la siguiente ronda propone el mismo número
    return t;
  };
  $('n-elim').addEventListener('keydown', ev => { if (ev.key === 'Enter' && !$('b-anim').disabled) aplicar(animar); });
  $('elim-menos').onclick = () => { $('n-elim').value = Math.max(0, (Number($('n-elim').value) || 0) - 1); pintarNotaElim(); };
  $('elim-mas').onclick = () => { $('n-elim').value = Math.min(M.MAX_ELIMINACIONES, (Number($('n-elim').value) || 0) + 1); pintarNotaElim(); };
  $('n-elim').addEventListener('input', pintarNotaElim);
  $('b-anim').onclick = () => aplicar(animar);
  $('b-pausa').onclick = () => aplicar(rifa.animacion === M.ANIM.PAUSADA ? M.reanudarAnimacion : M.pausarAnimacion);
  $('b-sel').onclick = () => aplicar(M.seleccionar);
  $('b-rev').onclick = () => aplicar(M.revelar);
  $('b-finrifa').onclick = () => aplicar(M.finalizarRifa);
  $('b-principal').onclick = () => { const s = siguiente(); if (s && s.op) aplicar(s.op); };

  const rondaAbierta = () => { const r = rifa && M.rondaActual(rifa); return r && r.estado === M.RONDA.EN_CURSO ? r : null; };

  function siguiente() {
    if (!rifa || rifa.estado !== M.ESTADO.EN_CURSO) return null;
    const r = rondaAbierta(), a = rifa.animacion;
    if (a === M.ANIM.GIRANDO) {
      const hechas = M.seleccionesDe(rifa, r.numero).length, tot = r.eliminaciones + 1;
      return { txt: 'REALIZAR SELECCIÓN', op: M.seleccionar, ayuda: `Selección ${hechas + 1} de ${tot}${hechas + 1 === tot ? ': esta persona será la ganadora' : ': esta persona será eliminada'}.` };
    }
    if (a === M.ANIM.PAUSADA) return { txt: 'REANUDAR ANIMACIÓN', op: M.reanudarAnimacion, ayuda: 'Animación en pausa.' };
    if (a === M.ANIM.DESACELERANDO) return { txt: 'DETENIENDO LA TÓMBOLA…', op: null, ayuda: 'El resultado se revelará solo en cuanto la tómbola se detenga.' };
    if (a === M.ANIM.LISTA) return { txt: 'REVELAR RESULTADO', op: M.revelar, ayuda: 'La tómbola se detuvo. Revela cuando estés listo.' };
    if (!rifa.disponibles.length) return { txt: 'FINALIZAR RIFA', op: M.finalizarRifa, ayuda: 'Ya no quedan participantes en la tómbola.' };
    if (r) {
      const hechas = M.seleccionesDe(rifa, r.numero).length;
      return { txt: 'INICIAR ANIMACIÓN', op: animar, ayuda: `Ronda ${dos(r.numero)} en curso · van ${hechas} de ${r.eliminaciones} eliminaciones.` };
    }
    const prev = M.rondaActual(rifa);
    return { txt: 'INICIAR ANIMACIÓN', op: animar, ayuda: (prev ? `La ronda ${dos(prev.numero)} terminó. ` : '') + `Escribe cuántas personas eliminar en la ronda ${dos(rifa.rondas.length + 1)} e inicia la animación.` };
  }

  /* Campo de eliminaciones: se propone el número de la ronda abierta, o el último usado. */
  function pintarElim() {
    const r = rondaAbierta(), a = rifa.animacion;
    const ctx = r ? 'r' + r.numero + ':' + r.eliminaciones : 'nueva' + rifa.rondas.length;
    if (ctx !== elimContexto) {
      elimContexto = ctx;
      const ult = LS.get('rifa.elim');
      $('n-elim').value = r ? r.eliminaciones : (Number.isInteger(ult) ? ult : 3);
    }
    const editable = rifa.estado === M.ESTADO.EN_CURSO && a === M.ANIM.DETENIDA && !rifa.pendiente && rifa.disponibles.length > 0;
    ['n-elim', 'elim-menos', 'elim-mas'].forEach(id => { $(id).disabled = !editable; });
    $('elim').classList.toggle('bloq', !editable);
    $('elim-l').textContent = `Personas a eliminar en la ronda ${dos(r ? r.numero : rifa.rondas.length + 1)}`;
    pintarNotaElim();
  }
  function pintarNotaElim() {
    if (!rifa) return;
    const r = rondaAbierta(), v = leerElim(), disp = rifa.disponibles.length;
    const hechas = r ? M.seleccionesDe(rifa, r.numero).length : 0;
    let t;
    if (rifa.animacion !== M.ANIM.DETENIDA || rifa.pendiente) t = 'Se puede cambiar antes de iniciar la siguiente animación.';
    else if (v === '' || !Number.isInteger(v) || v < 0) t = 'Escribe un número entero (0 = la primera persona que salga gana).';
    else if (v < hechas) t = `En esta ronda ya se eliminaron ${hechas}. El mínimo es ${hechas}.`;
    else if (v - hechas + 1 > disp) t = `Sólo quedan ${disp} participantes: el máximo para esta ronda es ${hechas + disp - 1}.`;
    else t = `La persona número ${v + 1} en salir será la ganadora` + (r ? ` (van ${hechas} ${hechas === 1 ? "eliminación" : "eliminaciones"}).` : '.') + ` Quedan ${disp} participantes.`;
    $('elim-nota').textContent = t;
  }

  /* ── Resultados ──────────────────────────────────────────────────── */
  $('b-exp').onclick = () => {
    if (!rifa) return;
    const datos = { exportado: M.ahora(), paquete: M.paquete(rifa), estadoCompleto: rifa };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' }));
    a.download = `respaldo-rifa-${rifa.idEjecucion}${rifa.modo === 'ensayo' ? '-ENSAYO' : ''}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $('b-nueva').onclick = () => {
    const b = $('b-nueva');
    if (b.dataset.confirmar !== '1') {
      b.dataset.confirmar = '1';
      b.textContent = rifa && rifa.modo === 'real' && rifa.envio.estado !== M.ENVIO.GUARDADO ? 'Confirmar: descartar sin enviar' : 'Confirmar: nueva rifa';
      setTimeout(() => { b.dataset.confirmar = ''; b.textContent = 'Nueva rifa'; }, 4000); return;
    }
    b.dataset.confirmar = ''; b.textContent = 'Nueva rifa';
    LS.del(claveRifa()); rifa = null; $('a-recuperar').hidden = true; pintar(); difundir();
    if (modo === 'real' && sesion) api('publicarVista', { vista: { estado: 'SIN_RIFA' } }).catch(() => {}); // los teléfonos vuelven al registro
    actualizarCifras();
  };

  /* ── Pintar ──────────────────────────────────────────────────────── */
  function guardar() {
    if (!LS.set(claveRifa(), rifa)) mostrarError('e-ronda', 'No se pudo guardar la copia local en este navegador. Exporta un respaldo.');
  }
  function mostrarError(id, msg) { const e = $(id); e.textContent = msg; e.hidden = false; }

  function pintar() {
    const enCurso = rifa && rifa.estado === M.ESTADO.EN_CURSO, fin = rifa && rifa.estado === M.ESTADO.FINALIZADA;
    const chip = $('c-rifa');
    chip.className = 'chip' + (enCurso ? ' ok' : '');
    chip.innerHTML = '<i></i>Rifa: ' + (enCurso ? 'en curso' : fin ? 'finalizada' : 'sin iniciar');
    $('p-config').hidden = !!rifa; $('p-ronda').hidden = !enCurso; $('p-fin').hidden = !fin;
    ['b-part', 'b-excl', 'b-act', 'b-regest'].forEach(id => { $(id).disabled = !!enCurso || (modo === 'ensayo' && id !== 'b-part'); });
    $('b-regest').textContent = $('b-regest').dataset.confirmar === '1' ? $('b-regest').textContent
      : resumen && resumen.estadoRegistro === 'REGISTRO_CERRADO' ? 'Abrir registro' : 'Cerrar registro';

    const sel = rifa ? rifa.selecciones : [];
    const gan = sel.filter(x => x.resultado === 'GANADOR').length;
    $('k-reg').textContent = resumen ? resumen.registrados : (rifa ? rifa.participantes.length : '--');
    $('k-disp').textContent = rifa ? rifa.disponibles.length + (rifa.pendiente ? 1 : 0) : (resumen ? resumen.participantes : '--');
    $('k-elim').textContent = rifa ? sel.length - gan : (resumen ? resumen.eliminados : 0);
    $('k-gan').textContent = rifa ? gan : (resumen ? resumen.ganadores : 0);
    $('k-ron').textContent = rifa ? rifa.rondas.filter(r => r.estado === M.RONDA.COMPLETA).length : 0;
    $('k-regest').textContent = !resumen ? '--' : resumen.estadoRegistro === 'REGISTRO_ABIERTO' ? 'Abierto' : resumen.estadoRegistro === 'REGISTRO_CERRADO' ? 'Cerrado' : resumen.estadoRegistro === 'ENSAYO' ? 'No aplica (ensayo)' : resumen.estadoRegistro;

    if (!rifa) pintarCalc();
    if (enCurso) {
      const r = rondaAbierta(), s = siguiente(), a = rifa.animacion;
      $('r-tit').textContent = r ? `RONDA ${dos(r.numero)} · personas a eliminar: ${r.eliminaciones}` : `RONDA ${dos(rifa.rondas.length + 1)} · por iniciar`;
      $('r-sig').innerHTML = esc(s.ayuda) + (rifa.pendiente ? ' <b>Resultado oculto.</b>' : '');
      $('b-principal').textContent = s.txt; $('b-principal').disabled = !s.op;
      pintarElim();
      $('b-anim').disabled = !(a === M.ANIM.DETENIDA && !rifa.pendiente && rifa.disponibles.length > 0);
      $('b-pausa').disabled = !(a === M.ANIM.GIRANDO || a === M.ANIM.PAUSADA);
      $('b-pausa').textContent = a === M.ANIM.PAUSADA ? 'Reanudar animación' : 'Pausar animación';
      $('b-sel').disabled = a !== M.ANIM.GIRANDO;
      $('b-rev').disabled = a !== M.ANIM.LISTA;
      $('b-finrifa').disabled = !!r || a !== M.ANIM.DETENIDA || !!rifa.pendiente;
      $('r-lista').innerHTML = rifa.rondas.slice().reverse().map(x => {
        const g = x.estado === M.RONDA.COMPLETA ? M.seleccionesDe(rifa, x.numero).find(y => y.resultado === 'GANADOR') : null;
        return `<div class="${r && x.numero === r.numero ? 'act' : ''}"><span>Ronda ${dos(x.numero)} · ${x.eliminaciones} ${x.eliminaciones === 1 ? 'eliminación' : 'eliminaciones'}</span><span>${g ? esc(g.nombreCompleto) : esc(x.estado)}</span></div>`;
      }).join('');
    }
    if (fin) {
      $('envio-est').textContent = rifa.modo === 'ensayo' ? 'No aplica (ensayo)' : rifa.envio.estado;
    }
    $('h-id').textContent = rifa ? rifa.idEjecucion : '';
    $('hist').innerHTML = sel.slice().reverse().map(x => `<tr><td class="n">${dos(x.ronda)}</td><td class="n">${x.orden}</td><td>${esc(x.nombreCompleto)}</td>
      <td><span class="tag ${x.resultado === 'GANADOR' ? 'g' : ''}">${x.resultado}</span></td><td class="n">${esc(x.fechaHora.slice(11))}</td></tr>`).join('');
    $('hist-v').hidden = sel.length > 0;
  }

  /* ── Participantes ficticios para ensayo ─────────────────────────── */
  function generarFicticios(n) {
    const N = ['Ana', 'Luis', 'María', 'José', 'Carmen', 'Jorge', 'Lucía', 'Pedro', 'Sofía', 'Miguel', 'Elena', 'Raúl', 'Paola', 'Iván', 'Diana', 'Andrés', 'Fernanda', 'Ricardo', 'Valeria', 'Óscar'];
    const A = ['García', 'Hernández', 'López', 'Martínez', 'González', 'Pérez', 'Sánchez', 'Ramírez', 'Torres', 'Flores', 'Rivera', 'Gómez', 'Díaz', 'Cruz', 'Morales', 'Ortiz', 'Reyes', 'Jiménez', 'Ruiz', 'Vargas'];
    const vistos = new Set(), lista = [];
    for (let i = 0; lista.length < n; i++) {
      const nom = `${N[i % 20]} ${A[Math.floor(i / 20) % 20]} ${A[(i * 7 + 3) % 20]}`;
      if (vistos.has(C.normalizarClave(nom))) continue;
      vistos.add(C.normalizarClave(nom));
      lista.push({ id: 'P-ENSAYO' + String(lista.length + 1).padStart(4, '0'), nombreCompleto: nom });
    }
    return lista;
  }

  /* ── Arranque ────────────────────────────────────────────────────── */
  if (sesion && sesion.token) entrar('real'); else difundir();
}
