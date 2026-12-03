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
const DEMORA_DESCARTE_MS = 4000;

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

  // Generar subconjuntos de tamaño >= 3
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

function obtenerSiguienteJugadorActivo(sala, desdeIdx) {
  if (!sala || !Array.isArray(sala.jugadores) || sala.jugadores.length === 0) return -1;
  let siguiente = (desdeIdx + 1) % sala.jugadores.length;
  let intentos = 0;
  while (sala.eliminados.includes(sala.jugadores[siguiente].usuario) && intentos < sala.jugadores.length) {
    siguiente = (siguiente + 1) % sala.jugadores.length;
    intentos++;
  }
  return siguiente;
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

  const turno = sala.manoActiva ? (sala.jugadores[sala.turnoIndex]?.usuario || '') : '';

  io.to(salaId).emit('estado_sala', {
    jugadores: sala.jugadores.map(j => ({
      usuario: j.usuario,
      esBot: j.esBot,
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
    manoActiva: sala.manoActiva,
    mazoCantidad: sala.mazo ? sala.mazo.length : 0,
    cartaPozo: sala.pozo && sala.pozo.length > 0 ? sala.pozo[sala.pozo.length - 1] : null,
    pozoCartas: sala.pozo ? sala.pozo : [],
    pozoCantidad: sala.pozo ? sala.pozo.length : 0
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
    ejecutarTurnoBot(salaId);
  }, DEMORA_DESCARTE_MS);
}

function ejecutarTurnoBot(salaId) {
  const sala = salas[salaId];
  if (!sala || !sala.manoActiva || sala.transicionDescarte) return;

  const bot = sala.jugadores[sala.turnoIndex];
  if (!bot || !bot.esBot || sala.eliminados.includes(bot.usuario)) return;

  if (sala.turnoTimer) {
    clearTimeout(sala.turnoTimer);
    sala.turnoTimer = null;
  }

  const manoId = sala.manoId;

  sala.turnoTimer = setTimeout(() => {
    if (!salas[salaId] || sala.manoId !== manoId || !sala.manoActiva || sala.transicionDescarte) return;
    if (sala.jugadores[sala.turnoIndex] !== bot) return;

    const evalActual = evaluarManoChinchon(bot.cartas);
    const cartaPozo = sala.pozo.length > 0 ? sala.pozo[sala.pozo.length - 1] : null;
    let roboDePozo = false;

    if (cartaPozo && !cartaPozo.bocaAbajo) {
      const evalConPozo = evaluarManoChinchon([...bot.cartas, cartaPozo]);
      for (const c of [...bot.cartas, cartaPozo]) {
        const resto = [...bot.cartas, cartaPozo].filter(x => x.id !== c.id);
        if (evaluarManoChinchon(resto).puntosSueltos + 2 < evalActual.puntosSueltos) {
          roboDePozo = true;
          break;
        }
      }
      if (evalConPozo.tieneChinchon) roboDePozo = true;
    }

    let robada;
    if (roboDePozo && cartaPozo && !cartaPozo.bocaAbajo) {
      robada = sala.pozo.pop();
      io.to(salaId).emit('chat_mensaje', {
        usuario: 'Bot',
        texto: `${bot.usuario} levantó el ${robada.numero} de ${robada.palo} del pozo.`
      });
    } else {
      if (sala.mazo.length === 0) {
        if (sala.pozo.length > 1) {
          const cima = sala.pozo.pop();
          sala.mazo = sala.pozo
            .map(({ bocaAbajo, ...rest }) => rest)
            .sort(() => Math.random() - 0.5);
          sala.pozo = [cima];
        } else {
          resolverRondaChinchon(salaId, bot.usuario, null);
          return;
        }
      }
      robada = sala.mazo.pop();
      io.to(salaId).emit('chat_mensaje', {
        usuario: 'Bot',
        texto: `${bot.usuario} robó una carta del mazo.`
      });
    }

    bot.cartas.push(robada);

    let mejorDescarteIdx = 0;
    let menorPuntajeRestante = Infinity;

    for (let i = 0; i < bot.cartas.length; i++) {
      const candidato = bot.cartas[i];
      const sinCandidato = bot.cartas.filter((_, idx) => idx !== i);
      const ev = evaluarManoChinchon(sinCandidato);
      const penalizacion = ev.puntosSueltos - valorCartaChinchon(candidato) * 0.05;
      if (penalizacion < menorPuntajeRestante) {
        menorPuntajeRestante = penalizacion;
        mejorDescarteIdx = i;
      }
    }

    const [descarte] = bot.cartas.splice(mejorDescarteIdx, 1);
    const evalTrasDescarte = evaluarManoChinchon(bot.cartas);

    if (evalTrasDescarte.tieneChinchon || evalTrasDescarte.puntosSueltos <= 5) {
      resolverRondaChinchon(salaId, bot.usuario, descarte);
      return;
    }

    const cartaPozoReal = { ...descarte, bocaAbajo: false };
    sala.pozo.push(cartaPozoReal);
    io.to(salaId).emit('chat_mensaje', {
      usuario: 'Bot',
      texto: `${bot.usuario} descartó el ${descarte.numero} de ${descarte.palo}.`
    });

    programarAvanceTrasDescarte(salaId, bot.usuario, cartaPozoReal, manoId);
  }, 1300);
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
    if (!sala.manoActiva && sala.jugadores.length < sala.maxJugadores && !sala.jugadores.find(j => j.usuario === usuario)) {
      const equipo = (sala.jugadores.length % 2) + 1;
      sala.jugadores.push({ id: socket.id, usuario, esBot: false, equipo, cartas: [] });
      if (sala.puntosJugadores[usuario] === undefined) sala.puntosJugadores[usuario] = 0;
    }

    emitirEstadoSala(salaId);
    io.to(salaId).emit('chat_mensaje', {
      usuario: 'Sistema',
      texto: `${usuario} se unió a la mesa de Chinchón (Modo ${sala.maxJugadores} jugadores · A ${sala.limitePuntos} pts).`
    });

    socket.to(salaId).emit('webrtc_nuevo_par');
  });

  socket.on('agregar_bot', (salaId) => {
    const sala = salas[salaId];
    if (!sala || sala.manoActiva || sala.jugadores.length >= sala.maxJugadores) return;

    const botNum = sala.jugadores.filter(j => j.esBot).length + 1;
    const equipo = (sala.jugadores.length % 2) + 1;
    const nombreBot = `🤖 Bot ${botNum}`;

    sala.jugadores.push({
      id: `bot-${Date.now()}-${botNum}`,
      usuario: nombreBot,
      esBot: true,
      equipo,
      cartas: []
    });
    if (sala.puntosJugadores[nombreBot] === undefined) sala.puntosJugadores[nombreBot] = 0;

    emitirEstadoSala(salaId);
    io.to(salaId).emit('chat_mensaje', {
      usuario: 'Sistema',
      texto: `${nombreBot} se sumó a la mesa de Chinchón.`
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

    ejecutarTurnoBot(salaId);
  });

  socket.on('robar_carta', ({ origen }) => {
    const salaId = socket.data?.salaId;
    const sala = salas[salaId];
    if (!sala || !sala.manoActiva) return;

    const jugador = sala.jugadores.find(j => j.id === socket.id);
    if (!jugador) return;

    if (sala.transicionDescarte) {
      socket.emit('aviso_juego', 'Esperá 4 segundos a que termine de mostrarse el descarte anterior.');
      return;
    }

    if (sala.jugadores[sala.turnoIndex] !== jugador) {
      socket.emit('aviso_juego', `No es tu turno. Le toca a ${sala.jugadores[sala.turnoIndex]?.usuario || 'otro jugador'}.`);
      return;
    }

    if (sala.faseTurno !== 'robar') {
      socket.emit('aviso_juego', 'Ya robaste en este turno. Ahora elegí una carta para descartar o cerrar.');
      return;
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
      if (sala.mazo.length === 0) {
        if (sala.pozo.length > 1) {
          const cima = sala.pozo.pop();
          sala.mazo = sala.pozo
            .filter(c => !c.bocaAbajo)
            .map(({ bocaAbajo, ...rest }) => rest)
            .sort(() => Math.random() - 0.5);
          sala.pozo = [cima];
        } else {
          socket.emit('aviso_juego', 'No quedan más cartas en el mazo.');
          return;
        }
      }
      robada = sala.mazo.pop();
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

    if (sala.transicionDescarte) {
      socket.emit('aviso_juego', 'Esperá 4 segundos antes de realizar otro descarte.');
      return;
    }

    if (sala.jugadores[sala.turnoIndex] !== jugador) {
      socket.emit('aviso_juego', 'No es tu turno.');
      return;
    }

    if (sala.faseTurno !== 'descartar') {
      socket.emit('aviso_juego', 'Primero tenés que robar una carta del mazo o del pozo.');
      return;
    }

    const idx = jugador.cartas.findIndex(c => c.id === carta.id);
    if (idx === -1) return;

    const [cartaReal] = jugador.cartas.splice(idx, 1);
    const cartaPozo = { ...cartaReal, bocaAbajo: false };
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

    if (sala.jugadores[sala.turnoIndex] !== jugador) {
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

    sala.jugadores = sala.jugadores.filter(j => j.id !== socket.id);
    if (sala.manoActiva) {
      limpiarTimersSala(sala);
      sala.transicionDescarte = false;
      sala.manoActiva = false;
      sala.manoId++;
      sala.jugadores.forEach(j => {
        j.cartas = [];
        enviarManoJugador(j);
      });
      io.to(salaId).emit('limpiar_mesa', { cartaInicialPozo: null });
      io.to(salaId).emit('chat_mensaje', { usuario: 'Sistema', texto: 'Se canceló la mano porque un jugador abandonó la sala.' });
    }
    if (sala.turnoIndex >= sala.jugadores.length) sala.turnoIndex = 0;
    emitirEstadoSala(salaId);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => console.log(`Servidor Chinchón corriendo en puerto ${PORT}`));
