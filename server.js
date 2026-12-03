const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const bcrypt = require('bcryptjs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const usuariosDB = {};
const salas = {};
const LIMITE_PUNTOS_DEF = 100;
const DEMORA_DESCARTE_MS = 3000;
const DIFICULTADES_VALIDAS = ['facil', 'normal', 'dificil'];

function normalizarDificultad(dif) {
  const val = String(dif || '').toLowerCase();
  return DIFICULTADES_VALIDAS.includes(val) ? val : 'normal';
}

function etiquetaDificultad(dif) {
  switch (normalizarDificultad(dif)) {
    case 'facil':
      return 'Fácil';
    case 'dificil':
      return 'Difícil';
    default:
      return 'Normal';
  }
}

function crearMazoChinchon() {
  const palos = ['espada', 'basto', 'oro', 'copa'];
  const numeros = [1, 2, 3, 4, 5, 6, 7, 10, 11, 12];
  const mazo = [];
  for (const palo of palos) {
    for (const numero of numeros) {
      mazo.push({
        numero,
        palo,
        id: `${numero}-${palo}`
      });
    }
  }
  return mazo.sort(() => Math.random() - 0.5);
}

function valorCartaChinchon(carta) {
  return carta.numero;
}

// Orden de secuencia en baraja española de 40 cartas: 1-2-3-4-5-6-7-10-11-12
function ordenSecuencia(numero) {
  const idx = [1, 2, 3, 4, 5, 6, 7, 10, 11, 12].indexOf(numero);
  return idx === -1 ? 99 : idx;
}

function esEscaleraValida(cartas) {
  if (!Array.isArray(cartas) || cartas.length < 3) return false;
  const paloBase = cartas[0].palo;
  if (!cartas.every(c => c.palo === paloBase)) return false;

  const ordenadas = [...cartas].sort((a, b) => ordenSecuencia(a.numero) - ordenSecuencia(b.numero));
  for (let i = 1; i < ordenadas.length; i++) {
    if (ordenSecuencia(ordenadas[i].numero) !== ordenSecuencia(ordenadas[i - 1].numero) + 1) {
      return false;
    }
  }
  return true;
}

function esPiernaValida(cartas) {
  if (!Array.isArray(cartas) || cartas.length < 3) return false;
  const numBase = cartas[0].numero;
  return cartas.every(c => c.numero === numBase);
}

// Calcula la mejor combinación de juegos (piernas y escaleras >= 3) para minimizar puntos sueltos
function evaluarManoChinchon(cartas) {
  if (!Array.isArray(cartas) || cartas.length === 0) {
    return { juegos: [], sueltas: [], puntosSueltos: 0, tieneChinchon: false };
  }

  const todosJuegos = [];
  const n = cartas.length;

  for (let mask = 1; mask < (1 << n); mask++) {
    const grupo = [];
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) grupo.push(cartas[i]);
    }
    if (grupo.length >= 3) {
      if (esPiernaValida(grupo)) {
        todosJuegos.push({ tipo: 'pierna', cartas: grupo, mask });
      } else if (esEscaleraValida(grupo)) {
        const ordenadas = [...grupo].sort((a, b) => ordenSecuencia(a.numero) - ordenSecuencia(b.numero));
        todosJuegos.push({ tipo: 'escalera', cartas: ordenadas, mask });
      }
    }
  }

  let mejor = {
    juegos: [],
    sueltas: [...cartas],
    puntosSueltos: cartas.reduce((acc, c) => acc + valorCartaChinchon(c), 0),
    tieneChinchon: false
  };

  function buscar(idx, maskUsada, elegidos) {
    const sueltas = cartas.filter((_, i) => !(maskUsada & (1 << i)));
    const puntosSueltas = sueltas.reduce((acc, c) => acc + valorCartaChinchon(c), 0);
    const tieneChinchon = elegidos.some(j => j.tipo === 'escalera' && j.cartas.length === 7);

    const esMejor =
      (tieneChinchon && !mejor.tieneChinchon) ||
      (tieneChinchon === mejor.tieneChinchon && puntosSueltas < mejor.puntosSueltos);

    if (esMejor) {
      mejor = {
        juegos: [...elegidos],
        sueltas,
        puntosSueltos,
        tieneChinchon
      };
    }

    for (let i = idx; i < todosJuegos.length; i++) {
      const juego = todosJuegos[i];
      if ((maskUsada & juego.mask) === 0) {
        elegidos.push(juego);
        buscar(i + 1, maskUsada | juego.mask, elegidos);
        elegidos.pop();
      }
    }
  }

  buscar(0, 0, []);
  return mejor;
}

function calcularPotencialCarta(carta, cartasRestantes) {
  let potencial = 0;
  const idxActual = ordenSecuencia(carta.numero);

  for (const otra of cartasRestantes) {
    if (otra.id === carta.id) continue;
    if (otra.numero === carta.numero) {
      potencial += 4.5;
    }
    if (otra.palo === carta.palo) {
      const idxOtra = ordenSecuencia(otra.numero);
      const diff = Math.abs(idxActual - idxOtra);
      if (diff === 1) potencial += 4;
      else if (diff === 2) potencial += 1.6;
    }
  }
  return potencial;
}

function describirCartaCorta(carta) {
  if (!carta) return '';
  return `${carta.numero} de ${carta.palo}`;
}

function emitirRazonamientoBot(salaId, bot, etapa, pasos, decision) {
  const sala = salas[salaId];
  if (!sala) return;

  const dif = normalizarDificultad(bot.dificultad);
  const entrada = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    bot: bot.usuario,
    dificultad: dif,
    dificultadLabel: etiquetaDificultad(dif),
    etapa,
    pasos,
    decision
  };

  if (!Array.isArray(sala.razonamientosBot)) {
    sala.razonamientosBot = [];
  }
  sala.razonamientosBot.unshift(entrada);
  if (sala.razonamientosBot.length > 25) {
    sala.razonamientosBot.length = 25;
  }

  io.to(salaId).emit('razonamiento_bot', entrada);
}

function limpiarTimersSala(sala) {
  if (!sala) return;
  if (sala.turnoTimer) {
    clearTimeout(sala.turnoTimer);
    sala.turnoTimer = null;
  }
  if (sala.descarteTimer) {
    clearTimeout(sala.descarteTimer);
    sala.descarteTimer = null;
  }
}

function limpiarCartasBocaAbajoDelPozo(pozo) {
  if (!Array.isArray(pozo)) return [];
  // Al iniciar una nueva ronda o reciclar cartas del pozo al mazo, se limpia el estado de corte boca abajo
  return pozo.map(({ bocaAbajo, ...rest }) => rest);
}

function obtenerSiguienteJugadorActivo(sala, desdeIdx) {
  if (!sala || !Array.isArray(sala.jugadores) || sala.jugadores.length === 0) return -1;
  const total = sala.jugadores.length;
  const inicio = ((desdeIdx % total) + total) % total;

  for (let paso = 1; paso <= total; paso++) {
    const candidatoIdx = (inicio + paso) % total;
    const jugador = sala.jugadores[candidatoIdx];
    if (jugador && !sala.eliminados.includes(jugador.usuario)) {
      return candidatoIdx;
    }
  }

  // Si todos figuraran eliminados por algún estado residual, se recupera la lista de activos
  sala.eliminados = [];
  return (inicio + 1) % total;
}

function asegurarTurnoValido(sala) {
  if (!sala || !Array.isArray(sala.jugadores) || sala.jugadores.length === 0) return null;

  if (typeof sala.turnoIndex !== 'number' || sala.turnoIndex < 0 || sala.turnoIndex >= sala.jugadores.length) {
    sala.turnoIndex = 0;
  }

  const actual = sala.jugadores[sala.turnoIndex];
  if (!actual || sala.eliminados.includes(actual.usuario)) {
    const idxValido = obtenerSiguienteJugadorActivo(sala, sala.turnoIndex - 1);
    if (idxValido === -1) return null;
    sala.turnoIndex = idxValido;
  }

  return sala.jugadores[sala.turnoIndex] || null;
}

function reponerMazoDesdePozoSiHaceFalta(sala) {
  if (sala.mazo.length > 0) return true;
  if (!Array.isArray(sala.pozo) || sala.pozo.length <= 1) return false;

  const cima = sala.pozo.pop();
  const cartasParaRebarajar = limpiarCartasBocaAbajoDelPozo(sala.pozo);
  if (cartasParaRebarajar.length === 0) {
    sala.pozo = [cima];
    return false;
  }

  sala.mazo = cartasParaRebarajar.sort(() => Math.random() - 0.5);
  sala.pozo = [cima];
  return true;
}

// --- RUTAS DE AUTENTICACIÓN ---
app.post('/api/registro', async (req, res) => {
  const { usuario, clave } = req.body;
  if (!usuario || !clave) return res.status(400).json({ error: 'Faltan datos' });
  if (usuariosDB[usuario]) return res.status(400).json({ error: 'El usuario ya existe' });

  const hash = await bcrypt.hash(clave, 10);
  usuariosDB[usuario] = { usuario, hash };
  res.json({ ok: true, usuario });
});

app.post('/api/login', async (req, res) => {
  const { usuario, clave } = req.body;
  const user = usuariosDB[usuario];
  if (!user) return res.status(400).json({ error: 'Usuario no encontrado' });

  const valida = await bcrypt.compare(clave, user.hash);
  if (!valida) return res.status(400).json({ error: 'Contraseña incorrecta' });

  res.json({ ok: true, usuario });
});

// --- FUNCIONES AUXILIARES DE SALA, POZO Y BOTS ---
function emitirEstadoSala(salaId) {
  const sala = salas[salaId];
  if (!sala) return;

  const jugadorTurno = sala.manoActiva ? asegurarTurnoValido(sala) : null;
  const turno = jugadorTurno ? jugadorTurno.usuario : '';

  io.to(salaId).emit('estado_sala', {
    jugadores: sala.jugadores.map(j => ({
      usuario: j.usuario,
      esBot: j.esBot,
      dificultad: j.esBot ? normalizarDificultad(j.dificultad) : null,
      dificultadLabel: j.esBot ? etiquetaDificultad(j.dificultad) : null,
      equipo: j.equipo,
      puntos: sala.puntosJugadores[j.usuario] || 0,
      eliminado: !!(sala.eliminados && sala.eliminados.includes(j.usuario)),
      cantidadCartas: j.cartas ? j.cartas.length : 0
    })),
    maxJugadores: sala.maxJugadores,
    limitePuntos: sala.limitePuntos,
    turnoActual: turno,
    faseTurno: sala.faseTurno || 'robar',
    transicionDescarte: !!sala.transicionDescarte,
    duracionDescarteMs: DEMORA_DESCARTE_MS,
    manoActiva: sala.manoActiva,
    mazoCantidad: sala.mazo ? sala.mazo.length : 0,
    cartaPozo: sala.pozo && sala.pozo.length > 0 ? sala.pozo[sala.pozo.length - 1] : null,
    pozoCartas: sala.pozo ? sala.pozo : [],
    pozoCantidad: sala.pozo ? sala.pozo.length : 0,
    razonamientosBot: sala.razonamientosBot || []
  });
}

function enviarManoJugador(jugador) {
  if (!jugador || jugador.esBot) return;
  const evalMano = evaluarManoChinchon(jugador.cartas);
  io.to(jugador.id).emit('tus_cartas', {
    cartas: jugador.cartas,
    puntosSueltos: evalMano.puntosSueltos,
    juegosDetectados: evalMano.juegos.map(j => ({
      tipo: j.tipo,
      cartas: j.cartas.map(c => c.id)
    })),
    tieneChinchon: evalMano.tieneChinchon
  });
}

function resolverRondaChinchon(salaId, cerradorUsuario, cartaDescarteCierre = null) {
  const sala = salas[salaId];
  if (!sala || !sala.manoActiva) return;

  const cerrador = sala.jugadores.find(j => j.usuario === cerradorUsuario);
  if (!cerrador) return;

  limpiarTimersSala(sala);
  sala.transicionDescarte = false;

  if (cartaDescarteCierre) {
    sala.pozo.push({ ...cartaDescarteCierre, bocaAbajo: true });
    io.to(salaId).emit('carta_tirada', {
      usuario: cerrador.usuario,
      carta: { ...cartaDescarteCierre, bocaAbajo: true },
      esCorte: true
    });
  } else if (sala.pozo.length > 0) {
    const cima = sala.pozo[sala.pozo.length - 1];
    cima.bocaAbajo = true;
    io.to(salaId).emit('corte_pozo', {
      usuario: cerrador.usuario,
      carta: cima
    });
  }

  const evalCerrador = evaluarManoChinchon(cerrador.cartas);
  const esChinchonDirecto = evalCerrador.tieneChinchon;

  sala.manoActiva = false;
  sala.manoId++;
  sala.faseTurno = 'robar';

  if (esChinchonDirecto) {
    io.to(salaId).emit('canto_anunciado', {
      usuario: cerrador.usuario,
      canto: '¡CHINCHÓN! GANA LA PARTIDA'
    });
    io.to(salaId).emit('chat_mensaje', {
      usuario: 'Árbitro',
      texto: `🃏 ¡CHINCHÓN DE ${cerrador.usuario}! Escalera natural de 7 cartas. ¡Victoria directa!`
    });
    sala.jugadores.forEach(j => {
      j.cartas = [];
      enviarManoJugador(j);
    });
    emitirEstadoSala(salaId);
    return;
  }

  io.to(salaId).emit('canto_anunciado', {
    usuario: cerrador.usuario,
    canto: `CIERRA CON ${evalCerrador.puntosSueltos} PTS`
  });

  const resumenPuntos = [];
  let alguienSuperoLimite = false;

  sala.jugadores.forEach(j => {
    if (sala.eliminados.includes(j.usuario)) return;
    const ev = evaluarManoChinchon(j.cartas);
    let sumaRonda = ev.puntosSueltos;

    if (j.usuario === cerrador.usuario) {
      sumaRonda = 0;
    } else if (ev.puntosSueltos <= evalCerrador.puntosSueltos) {
      sumaRonda = ev.puntosSueltos + 10;
    }

    sala.puntosJugadores[j.usuario] = (sala.puntosJugadores[j.usuario] || 0) + sumaRonda;
    resumenPuntos.push(`${j.usuario}: +${sumaRonda} (Total: ${sala.puntosJugadores[j.usuario]})`);

    if (sala.puntosJugadores[j.usuario] >= sala.limitePuntos) {
      alguienSuperoLimite = true;
      if (!sala.eliminados.includes(j.usuario)) {
        sala.eliminados.push(j.usuario);
      }
    }

    j.cartas = [];
    enviarManoJugador(j);
  });

  io.to(salaId).emit('chat_mensaje', {
    usuario: 'Árbitro',
    texto: `Cierre de ${cerrador.usuario} (${evalCerrador.puntosSueltos} pts). Marcador -> ${resumenPuntos.join(' | ')}`
  });

  const activos = sala.jugadores.filter(j => !sala.eliminados.includes(j.usuario));
  if (alguienSuperoLimite && activos.length <= 1) {
    const campeon = activos[0] ? activos[0].usuario : cerrador.usuario;
    io.to(salaId).emit('canto_anunciado', {
      usuario: 'CAMPEÓN',
      canto: `¡GANÓ ${campeon}!`
    });
    io.to(salaId).emit('chat_mensaje', {
      usuario: 'Sistema',
      texto: `🏆 ¡FIN DE LA PARTIDA! ${campeon} es el ganador al superar el límite de ${sala.limitePuntos} puntos los rivales. Podés repartir una nueva partida.`
    });
    sala.puntosJugadores = {};
    sala.eliminados = [];
  }

  emitirEstadoSala(salaId);
}

function programarAvanceTrasDescarte(salaId, usuarioDescarte, cartaReal, manoIdCaptura) {
  const sala = salas[salaId];
  if (!sala) return;

  if (sala.descarteTimer) {
    clearTimeout(sala.descarteTimer);
    sala.descarteTimer = null;
  }

  sala.transicionDescarte = true;
  io.to(salaId).emit('carta_tirada', {
    usuario: usuarioDescarte,
    carta: cartaReal,
    duracionMs: DEMORA_DESCARTE_MS,
    esCorte: false
  });
  emitirEstadoSala(salaId);

  sala.descarteTimer = setTimeout(() => {
    const salaActual = salas[salaId];
    if (!salaActual || salaActual.manoId !== manoIdCaptura || !salaActual.manoActiva) return;

    salaActual.descarteTimer = null;
    salaActual.transicionDescarte = false;
    salaActual.turnoIndex = obtenerSiguienteJugadorActivo(salaActual, salaActual.turnoIndex);
    salaActual.faseTurno = 'robar';

    emitirEstadoSala(salaId);
    programarTurnoSiCorresponde(salaId);
  }, DEMORA_DESCARTE_MS);
}

function decidirRoboBot(bot, evalActual, cartaPozo, manoConPozo) {
  const dif = normalizarDificultad(bot.dificultad);
  const pasos = [
    `Mano actual: ${evalActual.puntosSueltos} pts sueltos y ${evalActual.juegos.length} juego(s) armado(s).`
  ];

  if (!cartaPozo || cartaPozo.bocaAbajo) {
    pasos.push('No hay carta descubierta disponible en el pozo (o está boca abajo).');
    return {
      robaPozo: false,
      pasos,
      decision: 'Robar del mazo a ciegas'
    };
  }

  const descPozo = describirCartaCorta(cartaPozo);
  pasos.push(`Carta visible en el pozo: ${descPozo} (${valorCartaChinchon(cartaPozo)} pts).`);

  if (dif === 'facil') {
    const mejoraDirecta = manoConPozo && (manoConPozo.juegos.length > evalActual.juegos.length || manoConPozo.tieneChinchon);
    if (manoConPozo && manoConPozo.tieneChinchon) {
      pasos.push(`Con el ${descPozo} se completa Chinchón.`);
      return { robaPozo: true, pasos, decision: `Levantar ${descPozo} del pozo (Chinchón)` };
    }
    if (mejoraDirecta && Math.random() < 0.72) {
      pasos.push(`El ${descPozo} suma un juego o mejora parcial; decide levantarlo.`);
      return { robaPozo: true, pasos, decision: `Levantar ${descPozo} del pozo` };
    }
    pasos.push('Juega de forma simple sin analizar el descarte óptimo posterior.');
    return { robaPozo: false, pasos, decision: 'Robar del mazo' };
  }

  const cartasSimuladas = [...bot.cartas, cartaPozo];
  let mejorEvalPosible = null;
  let mejorCartaDescartable = null;

  for (let i = 0; i < cartasSimuladas.length; i++) {
    const candidata = cartasSimuladas[i];
    const resto = cartasSimuladas.filter((_, idx) => idx !== i);
    const evResto = evaluarManoChinchon(resto);
    const potencialResto = resto.reduce((acc, c) => acc + calcularPotencialCarta(c, resto), 0);
    const score = evResto.puntosSueltos * 10 - evResto.juegos.length * 18 - potencialResto * 0.45 - (evResto.tieneChinchon ? 200 : 0);

    if (!mejorEvalPosible || score < mejorEvalPosible.score) {
      mejorEvalPosible = { score, ev: evResto, potencial: potencialResto };
      mejorCartaDescartable = candidata;
    }
  }

  const potencialActual = bot.cartas.reduce((acc, c) => acc + calcularPotencialCarta(c, bot.cartas), 0);
  const scoreActual = evalActual.puntosSueltos * 10 - evalActual.juegos.length * 18 - potencialActual * 0.45;

  if (mejorEvalPosible?.ev?.tieneChinchon) {
    pasos.push(`Levantar ${descPozo} y descartar ${describirCartaCorta(mejorCartaDescartable)} habilita Chinchón.`);
    return { robaPozo: true, pasos, decision: `Levantar ${descPozo} del pozo (arma Chinchón)` };
  }

  const ganaPuntosSueltos = mejorEvalPosible && mejorEvalPosible.ev.puntosSueltos < evalActual.puntosSueltos;
  const ganaJuegos = mejorEvalPosible && mejorEvalPosible.ev.juegos.length > evalActual.juegos.length;

  if (dif === 'normal') {
    if (ganaJuegos || (ganaPuntosSueltos && evalActual.puntosSueltos - mejorEvalPosible.ev.puntosSueltos >= 2)) {
      pasos.push(
        `Al levantar ${descPozo} y soltar ${describirCartaCorta(mejorCartaDescartable)}, baja de ${evalActual.puntosSueltos} a ${mejorEvalPosible.ev.puntosSueltos} pts.`
      );
      return { robaPozo: true, pasos, decision: `Levantar ${descPozo} del pozo` };
    }
    pasos.push(`El ${descPozo} no mejora suficientemente la estructura actual; prefiere el mazo.`);
    return { robaPozo: false, pasos, decision: 'Robar del mazo' };
  }

  const mejoraEstrategica = mejorEvalPosible && (mejorEvalPosible.score + 8 < scoreActual || mejorEvalPosible.ev.puntosSueltos <= 5);
  if (mejoraEstrategica) {
    pasos.push(
      `Análisis avanzado: levantar ${descPozo} y descartar ${describirCartaCorta(mejorCartaDescartable)} deja ${mejorEvalPosible.ev.puntosSueltos} pts sueltos y mejora la sinapsis de la mano.`
    );
    return { robaPozo: true, pasos, decision: `Levantar ${descPozo} del pozo (jugada óptima)` };
  }

  pasos.push(`Análisis avanzado: levantar ${descPozo} expondría información sin reducir lo suficiente los puntos o el potencial.`);
  return { robaPozo: false, pasos, decision: 'Robar del mazo' };
}

function elegirDescarteBot(bot, manoCompleta) {
  const dif = normalizarDificultad(bot.dificultad);
  const pasos = [];

  if (dif === 'facil') {
    const evActual = evaluarManoChinchon(manoCompleta);
    const idsEnJuego = new Set(evActual.juegos.flatMap(j => j.cartas.map(c => c.id)));
    const candidatasSueltas = manoCompleta.filter(c => !idsEnJuego.has(c.id));
    const pool = candidatasSueltas.length > 0 ? candidatasSueltas : manoCompleta;
    const elegida = pool[Math.floor(Math.random() * pool.length)];
    pasos.push(`Modo Fácil: selecciona entre ${pool.length} carta(s) sin priorizar combinaciones futuras.`);
    return {
      carta: elegida,
      pasos,
      decision: `Descartar ${describirCartaCorta(elegida)}`
    };
  }

  let mejorCandidato = null;

  for (let i = 0; i < manoCompleta.length; i++) {
    const candidata = manoCompleta[i];
    const resto = manoCompleta.filter((_, idx) => idx !== i);
    const evResto = evaluarManoChinchon(resto);
    const potencialResto = resto.reduce((acc, c) => acc + calcularPotencialCarta(c, resto), 0);

    let costo =
      evResto.puntosSueltos * 10 -
      evResto.juegos.length * 22 -
      potencialResto * (dif === 'dificil' ? 0.65 : 0.35) +
      valorCartaChinchon(candidata) * (dif === 'dificil' ? 0.28 : 0.12);

    if (evResto.tieneChinchon) {
      costo -= 500;
    } else if (evResto.puntosSueltos <= 5) {
      costo -= 120;
    }

    if (!mejorCandidato || costo < mejorCandidato.costo) {
      mejorCandidato = { carta: candidata, evResto, costo };
    }
  }

  const elegida = mejorCandidato.carta;
  pasos.push(
    `Si descarta ${describirCartaCorta(elegida)}, queda con ${mejorCandidato.evResto.puntosSueltos} pts sueltos y ${mejorCandidato.evResto.juegos.length} juego(s).`
  );
  if (dif === 'dificil') {
    pasos.push('Conserva pares y cartas consecutivas del mismo palo para mantener abiertas escaleras y piernas.');
  }

  return {
    carta: elegida,
    pasos,
    decision: `Descartar ${describirCartaCorta(elegida)}`
  };
}

function ejecutarTurnoBot(salaId) {
  const sala = salas[salaId];
  if (!sala || !sala.manoActiva || sala.transicionDescarte) return;

  const bot = asegurarTurnoValido(sala);
  if (!bot || !bot.esBot) return;

  if (sala.turnoTimer) {
    clearTimeout(sala.turnoTimer);
    sala.turnoTimer = null;
  }

  const manoId = sala.manoId;
  const botId = bot.id;

  sala.turnoTimer = setTimeout(() => {
    const salaActual = salas[salaId];
    if (!salaActual || salaActual.manoId !== manoId || !salaActual.manoActiva || salaActual.transicionDescarte) return;

    const botActual = asegurarTurnoValido(salaActual);
    if (!botActual || !botActual.esBot || botActual.id !== botId) return;

    try {
      if (!Array.isArray(botActual.cartas) || botActual.cartas.length === 0) {
        const mazoRespaldo = crearMazoChinchon();
        botActual.cartas = mazoRespaldo.splice(0, 7);
      }

      const evalActual = evaluarManoChinchon(botActual.cartas);
      const cartaPozo = salaActual.pozo.length > 0 ? salaActual.pozo[salaActual.pozo.length - 1] : null;
      const manoConPozo = cartaPozo && !cartaPozo.bocaAbajo
        ? evaluarManoChinchon([...botActual.cartas, cartaPozo])
        : null;

      const decisionRobo = decidirRoboBot(botActual, evalActual, cartaPozo, manoConPozo);
      emitirRazonamientoBot(salaId, botActual, 'Robo', decisionRobo.pasos, decisionRobo.decision);

      let robada = null;
      if (decisionRobo.robaPozo && cartaPozo && !cartaPozo.bocaAbajo) {
        const sacada = salaActual.pozo.pop();
        robada = { numero: sacada.numero, palo: sacada.palo, id: sacada.id };
        io.to(salaId).emit('chat_mensaje', {
          usuario: 'Bot',
          texto: `${botActual.usuario} levantó el ${robada.numero} de ${robada.palo} del pozo.`
        });
      } else {
        const hayCartas = reponerMazoDesdePozoSiHaceFalta(salaActual);
        if (!hayCartas) {
          resolverRondaChinchon(salaId, botActual.usuario, null);
          return;
        }
        robada = salaActual.mazo.pop();
        io.to(salaId).emit('chat_mensaje', {
          usuario: 'Bot',
          texto: `${botActual.usuario} robó una carta del mazo.`
        });
      }

      if (!robada) {
        salaActual.turnoIndex = obtenerSiguienteJugadorActivo(salaActual, salaActual.turnoIndex);
        salaActual.faseTurno = 'robar';
        emitirEstadoSala(salaId);
        programarTurnoSiCorresponde(salaId);
        return;
      }

      const manoConRobada = [...botActual.cartas, robada];
      const decisionDescarte = elegirDescarteBot(botActual, manoConRobada);
      const descarte = decisionDescarte.carta || manoConRobada[manoConRobada.length - 1];
      const idxDescarte = manoConRobada.findIndex(c => c.id === descarte.id);
      if (idxDescarte >= 0) {
        manoConRobada.splice(idxDescarte, 1);
      }
      botActual.cartas = manoConRobada;

      const evalTrasDescarte = evaluarManoChinchon(botActual.cartas);

      if (evalTrasDescarte.tieneChinchon || evalTrasDescarte.puntosSueltos <= 5) {
        const motivoCierre = evalTrasDescarte.tieneChinchon
          ? `Cierra con ¡CHINCHÓN! y descarta ${describirCartaCorta(descarte)}`
          : `Cierra la ronda con ${evalTrasDescarte.puntosSueltos} pts sueltos (descarta ${describirCartaCorta(descarte)})`;
        emitirRazonamientoBot(
          salaId,
          botActual,
          'Cierre',
          [...decisionDescarte.pasos, `Alcanza condición de cierre (${evalTrasDescarte.puntosSueltos} pts sueltos).`],
          motivoCierre
        );
        resolverRondaChinchon(salaId, botActual.usuario, descarte);
        return;
      }

      emitirRazonamientoBot(salaId, botActual, 'Descarte', decisionDescarte.pasos, decisionDescarte.decision);

      const cartaPozoReal = { numero: descarte.numero, palo: descarte.palo, id: descarte.id, bocaAbajo: false };
      salaActual.pozo.push(cartaPozoReal);
      io.to(salaId).emit('chat_mensaje', {
        usuario: 'Bot',
        texto: `${botActual.usuario} descartó el ${descarte.numero} de ${descarte.palo}.`
      });

      programarAvanceTrasDescarte(salaId, botActual.usuario, cartaPozoReal, manoId);
    } catch (err) {
      console.error(`Error en turno de ${botActual.usuario} en sala ${salaId}:`, err);
      salaActual.transicionDescarte = false;
      salaActual.faseTurno = 'robar';
      salaActual.turnoIndex = obtenerSiguienteJugadorActivo(salaActual, salaActual.turnoIndex);
      emitirEstadoSala(salaId);
      programarTurnoSiCorresponde(salaId);
    }
  }, 1100);
}

function programarTurnoSiCorresponde(salaId) {
  const sala = salas[salaId];
  if (!sala || !sala.manoActiva || sala.transicionDescarte) return;
  const jugadorActual = asegurarTurnoValido(sala);
  if (!jugadorActual) return;
  if (jugadorActual.esBot) {
    ejecutarTurnoBot(salaId);
  }
}

// --- LÓGICA EN TIEMPO REAL ---
io.on('connection', (socket) => {
  socket.on('unirse_sala', ({ salaId, usuario, maxJugadores, limitePuntos }) => {
    socket.join(salaId);
    socket.data = { salaId, usuario };

    if (!salas[salaId]) {
      salas[salaId] = {
        jugadores: [],
        puntosJugadores: {},
        eliminados: [],
        mazo: [],
        pozo: [],
        razonamientosBot: [],
        turnoIndex: 0,
        manoInicialIndex: -1,
        faseTurno: 'robar',
        transicionDescarte: false,
        manoActiva: false,
        manoId: 0,
        turnoTimer: null,
        descarteTimer: null,
        maxJugadores: parseInt(maxJugadores) || 2,
        limitePuntos: parseInt(limitePuntos) || LIMITE_PUNTOS_DEF
      };
    }

    const sala = salas[salaId];
    const existente = sala.jugadores.find(j => j.usuario === usuario);

    if (existente && !existente.esBot) {
      existente.id = socket.id;
    } else if (!sala.manoActiva && sala.jugadores.length < sala.maxJugadores && !existente) {
      const equipo = (sala.jugadores.length % 2) + 1;
      sala.jugadores.push({ id: socket.id, usuario, esBot: false, equipo, cartas: [] });
      if (sala.puntosJugadores[usuario] === undefined) sala.puntosJugadores[usuario] = 0;
    }

    emitirEstadoSala(salaId);
    const jugadorConectado = sala.jugadores.find(j => j.id === socket.id);
    if (jugadorConectado && sala.manoActiva) {
      enviarManoJugador(jugadorConectado);
    }

    io.to(salaId).emit('chat_mensaje', {
      usuario: 'Sistema',
      texto: `${usuario} se unió a la mesa de Chinchón (Modo ${sala.maxJugadores} jugadores · A ${sala.limitePuntos} pts).`
    });

    socket.to(salaId).emit('webrtc_nuevo_par');
  });

  socket.on('agregar_bot', (payload) => {
    const salaId = typeof payload === 'string' ? payload : payload?.salaId;
    const dificultad = normalizarDificultad(typeof payload === 'object' ? payload?.dificultad : 'normal');
    const sala = salas[salaId];
    if (!sala || sala.manoActiva || sala.jugadores.length >= sala.maxJugadores) return;

    const botNum = sala.jugadores.filter(j => j.esBot).length + 1;
    const equipo = (sala.jugadores.length % 2) + 1;
    const nombreBot = `🤖 Bot ${botNum}`;

    sala.jugadores.push({
      id: `bot-${Date.now()}-${botNum}`,
      usuario: nombreBot,
      esBot: true,
      dificultad,
      equipo,
      cartas: []
    });
    if (sala.puntosJugadores[nombreBot] === undefined) sala.puntosJugadores[nombreBot] = 0;

    emitirEstadoSala(salaId);
    io.to(salaId).emit('chat_mensaje', {
      usuario: 'Sistema',
      texto: `${nombreBot} (${etiquetaDificultad(dificultad)}) se sumó a la mesa de Chinchón.`
    });
  });

  socket.on('cambiar_dificultad_bot', ({ salaId, usuarioBot, dificultad }) => {
    const sala = salas[salaId];
    if (!sala) return;

    const bot = sala.jugadores.find(j => j.esBot && j.usuario === usuarioBot);
    if (!bot) return;

    const nuevaDif = normalizarDificultad(dificultad);
    bot.dificultad = nuevaDif;

    emitirEstadoSala(salaId);
    io.to(salaId).emit('chat_mensaje', {
      usuario: 'Sistema',
      texto: `${bot.usuario} ahora juega en dificultad ${etiquetaDificultad(nuevaDif)}.`
    });
  });

  socket.on('quitar_bots', (salaId) => {
    const sala = salas[salaId];
    if (!sala || sala.manoActiva) return;
    sala.jugadores = sala.jugadores.filter(j => !j.esBot);
    sala.manoInicialIndex = -1;
    emitirEstadoSala(salaId);
    io.to(salaId).emit('chat_mensaje', { usuario: 'Sistema', texto: 'Se quitaron los bots de la mesa.' });
  });

  socket.on('repartir', (salaId) => {
    const sala = salas[salaId];
    if (!sala || sala.jugadores.length < 2) return;

    if (sala.manoActiva) {
      socket.emit('aviso_juego', 'Hay una ronda de Chinchón en curso. Cerrá la ronda antes de repartir.');
      return;
    }

    limpiarTimersSala(sala);
    sala.transicionDescarte = false;
    sala.razonamientosBot = [];
    sala.eliminados = [];

    const mazo = crearMazoChinchon();
    sala.jugadores.forEach(j => {
      j.cartas = mazo.splice(0, 7);
    });

    const primeraPozo = { ...mazo.pop(), bocaAbajo: false };
    sala.pozo = [primeraPozo];
    sala.mazo = mazo;
    sala.manoActiva = true;
    sala.manoId++;
    sala.faseTurno = 'robar';

    sala.manoInicialIndex = (sala.manoInicialIndex + 1) % sala.jugadores.length;
    sala.turnoIndex = sala.manoInicialIndex;

    sala.jugadores.forEach(j => enviarManoJugador(j));

    io.to(salaId).emit('limpiar_mesa', { cartaInicialPozo: primeraPozo });
    emitirEstadoSala(salaId);
    io.to(salaId).emit('chat_mensaje', {
      usuario: 'Sistema',
      texto: `¡Se repartieron 7 cartas a cada jugador! Sale ${sala.jugadores[sala.turnoIndex].usuario}.`
    });

    programarTurnoSiCorresponde(salaId);
  });

  socket.on('robar_carta', ({ origen }) => {
    const salaId = socket.data?.salaId;
    const sala = salas[salaId];
    if (!sala || !sala.manoActiva) return;

    const jugador = sala.jugadores.find(j => j.id === socket.id);
    if (!jugador) return;

    const turnoJugador = asegurarTurnoValido(sala);
    if (!turnoJugador || turnoJugador.id !== jugador.id) {
      socket.emit('aviso_juego', `No es tu turno. Le toca a ${turnoJugador?.usuario || 'otro jugador'}.`);
      return;
    }

    // Si quedó trabada la bandera de transición sin timer activo, se destraba de forma segura
    if (sala.transicionDescarte) {
      if (!sala.descarteTimer) {
        sala.transicionDescarte = false;
        sala.faseTurno = 'robar';
      } else {
        socket.emit('aviso_juego', 'Esperá 3 segundos a que termine de mostrarse el descarte anterior.');
        return;
      }
    }

    if (sala.faseTurno !== 'robar') {
      if (jugador.cartas.length <= 7) {
        sala.faseTurno = 'robar';
      } else {
        socket.emit('aviso_juego', 'Ya robaste en este turno. Ahora elegí una carta para descartar o cerrar.');
        return;
      }
    }

    let robada = null;
    if (origen === 'pozo') {
      const cimaPozo = sala.pozo.length > 0 ? sala.pozo[sala.pozo.length - 1] : null;
      if (!cimaPozo) {
        socket.emit('aviso_juego', 'El pozo está vacío.');
        return;
      }
      if (cimaPozo.bocaAbajo) {
        socket.emit('aviso_juego', 'La carta de corte está boca abajo y no se puede levantar.');
        return;
      }
      const sacada = sala.pozo.pop();
      robada = { numero: sacada.numero, palo: sacada.palo, id: sacada.id };
    } else {
      const hayCartas = reponerMazoDesdePozoSiHaceFalta(sala);
      if (!hayCartas) {
        socket.emit('aviso_juego', 'No quedan más cartas en el mazo para robar.');
        return;
      }
      robada = sala.mazo.pop();
    }

    if (!robada) {
      socket.emit('aviso_juego', 'No se pudo obtener la carta. Intentá nuevamente.');
      return;
    }

    jugador.cartas.push(robada);
    sala.faseTurno = 'descartar';

    enviarManoJugador(jugador);
    emitirEstadoSala(salaId);
    io.to(salaId).emit('chat_mensaje', {
      usuario: 'Sistema',
      texto: `${jugador.usuario} robó ${origen === 'pozo' ? `el ${robada.numero} de ${robada.palo} del pozo` : 'una carta del mazo'}.`
    });
  });

  socket.on('descartar_carta', ({ carta }) => {
    const salaId = socket.data?.salaId;
    const sala = salas[salaId];
    if (!sala || !sala.manoActiva || !carta) return;

    const jugador = sala.jugadores.find(j => j.id === socket.id);
    if (!jugador) return;

    const turnoJugador = asegurarTurnoValido(sala);
    if (!turnoJugador || turnoJugador.id !== jugador.id) {
      socket.emit('aviso_juego', 'No es tu turno.');
      return;
    }

    if (sala.transicionDescarte && sala.descarteTimer) {
      socket.emit('aviso_juego', 'Esperá 3 segundos antes de realizar otro descarte.');
      return;
    }

    if (sala.faseTurno !== 'descartar') {
      socket.emit('aviso_juego', 'Primero tenés que robar una carta del mazo o del pozo.');
      return;
    }

    const idx = jugador.cartas.findIndex(c => c.id === carta.id);
    if (idx === -1) return;

    const [cartaReal] = jugador.cartas.splice(idx, 1);
    const cartaPozo = { numero: cartaReal.numero, palo: cartaReal.palo, id: cartaReal.id, bocaAbajo: false };
    sala.pozo.push(cartaPozo);
    sala.faseTurno = 'espera_descarte';

    enviarManoJugador(jugador);
    programarAvanceTrasDescarte(salaId, jugador.usuario, cartaPozo, sala.manoId);
  });

  socket.on('cerrar_ronda', ({ cartaDescarte }) => {
    const salaId = socket.data?.salaId;
    const sala = salas[salaId];
    if (!sala || !sala.manoActiva) return;

    const jugador = sala.jugadores.find(j => j.id === socket.id);
    if (!jugador) return;

    const turnoJugador = asegurarTurnoValido(sala);
    if (!turnoJugador || turnoJugador.id !== jugador.id) {
      socket.emit('aviso_juego', 'Solo podés cerrar en tu turno.');
      return;
    }

    let descarteReal = null;
    if (sala.faseTurno === 'descartar' && jugador.cartas.length === 8) {
      if (!cartaDescarte) {
        socket.emit('aviso_juego', 'Seleccioná o descartá una carta para cerrar con 7 cartas.');
        return;
      }
      const idx = jugador.cartas.findIndex(c => c.id === cartaDescarte.id);
      if (idx === -1) return;
      [descarteReal] = jugador.cartas.splice(idx, 1);
    }

    const ev = evaluarManoChinchon(jugador.cartas);
    if (!ev.tieneChinchon && ev.puntosSueltos > 5) {
      if (descarteReal) jugador.cartas.push(descarteReal);
      enviarManoJugador(jugador);
      socket.emit('aviso_juego', `No podés cerrar con ${ev.puntosSueltos} puntos sueltos (necesitás 5 o menos, o Chinchón).`);
      return;
    }

    resolverRondaChinchon(salaId, jugador.usuario, descarteReal);
  });

  socket.on('modificar_puntos_jugador', ({ salaId, usuario, delta }) => {
    const sala = salas[salaId];
    if (!sala) return;
    sala.puntosJugadores[usuario] = Math.max(0, (sala.puntosJugadores[usuario] || 0) + delta);
    emitirEstadoSala(salaId);
  });

  socket.on('chat_enviar', ({ salaId, usuario, texto }) => {
    io.to(salaId).emit('chat_mensaje', { usuario, texto });
  });

  socket.on('webrtc_signal', ({ salaId, signal }) => {
    socket.to(salaId).emit('webrtc_signal', signal);
  });

  socket.on('disconnect', () => {
    const { salaId } = socket.data || {};
    const sala = salas[salaId];
    if (!sala) return;

    const idxDesconectado = sala.jugadores.findIndex(j => j.id === socket.id);
    if (idxDesconectado === -1) return;

    sala.jugadores.splice(idxDesconectado, 1);

    if (sala.manoActiva) {
      if (sala.jugadores.length < 2) {
        limpiarTimersSala(sala);
        sala.transicionDescarte = false;
        sala.manoActiva = false;
        sala.manoId++;
        sala.jugadores.forEach(j => {
          j.cartas = [];
          enviarManoJugador(j);
        });
        io.to(salaId).emit('limpiar_mesa', { cartaInicialPozo: null });
        io.to(salaId).emit('chat_mensaje', {
          usuario: 'Sistema',
          texto: 'Se canceló la mano porque no quedan suficientes jugadores en la mesa.'
        });
      } else {
        if (idxDesconectado < sala.turnoIndex) {
          sala.turnoIndex = Math.max(0, sala.turnoIndex - 1);
        } else if (idxDesconectado === sala.turnoIndex) {
          sala.turnoIndex = sala.turnoIndex % sala.jugadores.length;
          sala.faseTurno = 'robar';
          sala.transicionDescarte = false;
        }
        asegurarTurnoValido(sala);
        programarTurnoSiCorresponde(salaId);
      }
    } else if (sala.turnoIndex >= sala.jugadores.length) {
      sala.turnoIndex = 0;
    }

    emitirEstadoSala(salaId);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => console.log(`Servidor Chinchón corriendo en puerto ${PORT}`));
