const socket = io();
let miUsuario = '';
let miSala = '';
let misCartas = [];
let misJuegosIds = new Set();
let cartaSeleccionadaIdx = null;
let turnoActual = '';
let faseTurno = 'robar';
let transicionDescarte = false;
let manoActiva = false;
let ultimoEstadoJugadores = [];
let razonamientosBot = [];

let pozoHistorialVisual = [];
let intervaloContadorPozo = null;

let localStream = null;
let peerConnection = null;
let microfonoActivo = false;
const rtcConfig = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

function obtenerIconoPalo(palo, x, y, escala = 1, rotacion = 0) {
  const tf = `translate(${x}, ${y}) rotate(${rotacion}) scale(${escala})`;
  if (palo === 'oro') {
    return `<g transform="${tf}">
      <circle cx="0" cy="0" r="10.5" fill="#facc15" stroke="#1e293b" stroke-width="1.2"/>
      <circle cx="0" cy="0" r="8" fill="#fde047" stroke="#854d0e" stroke-width="0.8"/>
      <path d="M-3.5 -2 Q0 -5 3.5 -2 M-2 -0.5 h1.5 M1 -0.5 h1.5 M-2.5 2.5 Q0 4.5 2.5 2.5" fill="none" stroke="#854d0e" stroke-width="0.9" stroke-linecap="round"/>
    </g>`;
  }
  if (palo === 'copa') {
    return `<g transform="${tf}">
      <path d="M-7 -10 H7 L5.5 -2 C4.5 2 2 3 1.5 3 V7 H5.5 V9.5 H-5.5 V7 H-1.5 V3 C-2 3 -4.5 2 -5.5 -2 Z" fill="#facc15" stroke="#1e293b" stroke-width="1.1"/>
      <path d="M-6.3 -7 H6.3 L5.2 -2.2 H-5.2 Z" fill="#dc2626"/>
      <line x1="-6" y1="-4.5" x2="6" y2="-4.5" stroke="#facc15" stroke-width="0.8" stroke-dasharray="1.5 1.5"/>
    </g>`;
  }
  if (palo === 'espada') {
    return `<g transform="${tf}">
      <path d="M0 -14 L2.4 -10 L2 6 H-2 L-2.4 -10 Z" fill="#60a5fa" stroke="#1e293b" stroke-width="1"/>
      <line x1="0" y1="-12" x2="0" y2="5" stroke="#eff6ff" stroke-width="0.8"/>
      <rect x="-5.5" y="6" width="11" height="2.4" rx="1" fill="#facc15" stroke="#1e293b" stroke-width="0.9"/>
      <rect x="-1.4" y="8.4" width="2.8" height="4.2" fill="#dc2626" stroke="#1e293b" stroke-width="0.8"/>
      <circle cx="0" cy="13.5" r="1.8" fill="#facc15" stroke="#1e293b" stroke-width="0.8"/>
    </g>`;
  }
  return `<g transform="${tf}">
    <path d="M-2.2 -13 C0 -14.5 2.4 -13.5 2.8 -10 L3.5 9 C3.7 12.5 1.5 14 -0.8 13.5 C-3 13 -3.5 10.5 -3.2 7 Z" fill="#65a30d" stroke="#1e293b" stroke-width="1.1"/>
    <path d="M-1 -10 L1.5 -6 M-1.5 -2 L1.8 2 M-1.2 6 L1.5 9" stroke="#dc2626" stroke-width="1.3" stroke-linecap="round"/>
    <ellipse cx="-3" cy="-4" rx="1.6" ry="0.9" fill="#facc15" stroke="#1e293b" stroke-width="0.6"/>
    <ellipse cx="3.2" cy="4" rx="1.6" ry="0.9" fill="#facc15" stroke="#1e293b" stroke-width="0.6"/>
  </g>`;
}

function obtenerSVGNaipesEspanol(numero, palo) {
  if (numero === 1) {
    if (palo === 'oro') {
      return `<svg viewBox="0 0 80 112" class="naipe-svg">
        <path d="M22 26 L16 40 L20 56 L16 72 L24 84 H56 L64 72 L60 56 L64 40 L58 26 Z" fill="#16a34a" stroke="#1e293b" stroke-width="1.2"/>
        <path d="M26 22 H54 L50 32 H30 Z" fill="#dc2626" stroke="#1e293b" stroke-width="1.1"/>
        <rect x="24" y="80" width="32" height="10" rx="2" fill="#facc15" stroke="#1e293b" stroke-width="1.1"/>
        <text x="40" y="87.5" font-size="6.5" font-weight="900" text-anchor="middle" fill="#1e293b">BARAJA</text>
        <circle cx="40" cy="54" r="21" fill="#facc15" stroke="#1e293b" stroke-width="1.5"/>
        <circle cx="40" cy="54" r="16.5" fill="#fde047" stroke="#854d0e" stroke-width="1"/>
        <path d="M33 49 Q40 44 47 49 M35 53 h3 M42 53 h3 M35 59 Q40 63 45 59" fill="none" stroke="#854d0e" stroke-width="1.4" stroke-linecap="round"/>
      </svg>`;
    }
    if (palo === 'copa') {
      return `<svg viewBox="0 0 80 112" class="naipe-svg">
        <polygon points="34,20 40,12 46,20" fill="#facc15" stroke="#1e293b" stroke-width="1.2"/>
        <path d="M22 24 H58 L53 56 C50 68 30 68 27 56 Z" fill="#facc15" stroke="#1e293b" stroke-width="1.5"/>
        <path d="M24 34 H56 L53 54 C50 63 30 63 27 54 Z" fill="#dc2626"/>
        <line x1="25" y1="43" x2="55" y2="43" stroke="#facc15" stroke-width="2" stroke-dasharray="3 2"/>
        <rect x="36" y="65" width="8" height="22" fill="#facc15" stroke="#1e293b" stroke-width="1.4"/>
        <ellipse cx="40" cy="76" rx="7" ry="3.5" fill="#fde047" stroke="#1e293b" stroke-width="1.2"/>
        <path d="M23 94 H57 L51 87 H29 Z" fill="#facc15" stroke="#1e293b" stroke-width="1.5"/>
      </svg>`;
    }
    if (palo === 'espada') {
      return `<svg viewBox="0 0 80 112" class="naipe-svg">
        <g transform="translate(40,56) rotate(-32)">
          <path d="M0 -44 L4.5 -35 L3.8 18 H-3.8 L-4.5 -35 Z" fill="#60a5fa" stroke="#1e293b" stroke-width="1.4"/>
          <line x1="0" y1="-40" x2="0" y2="16" stroke="#eff6ff" stroke-width="1.2"/>
          <path d="M-12 18 H12 L10 23 H-10 Z" fill="#facc15" stroke="#1e293b" stroke-width="1.3"/>
          <rect x="-2.8" y="23" width="5.6" height="12" fill="#dc2626" stroke="#1e293b" stroke-width="1.2"/>
          <circle cx="0" cy="38" r="3.5" fill="#facc15" stroke="#1e293b" stroke-width="1.2"/>
        </g>
      </svg>`;
    }
    return `<svg viewBox="0 0 80 112" class="naipe-svg">
      <g transform="translate(40,56) rotate(-28)">
        <path d="M-5 -42 C0 -46 5 -43 6 -34 L8 32 C8.5 40 3 44 -2 43 C-7 42 -8 35 -7.5 26 Z" fill="#65a30d" stroke="#1e293b" stroke-width="1.5"/>
        <path d="M-2 -32 L3 -22 M-3 -10 L4 -2 M-2 12 L3 22" stroke="#dc2626" stroke-width="2.2" stroke-linecap="round"/>
        <ellipse cx="-7" cy="-16" rx="3.5" ry="2" fill="#facc15" stroke="#1e293b" stroke-width="1"/>
        <ellipse cx="7.5" cy="8" rx="3.5" ry="2" fill="#facc15" stroke="#1e293b" stroke-width="1"/>
      </g>
    </svg>`;
  }

  if (numero >= 10) {
    const colorTunica = palo === 'oro' ? '#facc15' : palo === 'copa' ? '#dc2626' : palo === 'espada' ? '#3b82f6' : '#65a30d';
    const colorSec = palo === 'oro' ? '#dc2626' : palo === 'copa' ? '#facc15' : palo === 'espada' ? '#dc2626' : '#facc15';
    const iconoEmblema = obtenerIconoPalo(palo, 20, 26, 0.72, 0);

    if (numero === 10) {
      return `<svg viewBox="0 0 80 112" class="naipe-svg">
        ${iconoEmblema}
        <circle cx="44" cy="25" r="6.5" fill="#fed7aa" stroke="#1e293b" stroke-width="1.2"/>
        <path d="M37 22 Q44 15 51 22 Z" fill="${colorSec}" stroke="#1e293b" stroke-width="1.1"/>
        <path d="M35 32 H53 L56 62 H32 Z" fill="${colorTunica}" stroke="#1e293b" stroke-width="1.3"/>
        <line x1="44" y1="32" x2="44" y2="62" stroke="${colorSec}" stroke-width="2"/>
        <path d="M36 62 L35 94 H42 L44 68 L46 94 H53 L52 62 Z" fill="${colorSec}" stroke="#1e293b" stroke-width="1.2"/>
        <ellipse cx="37" cy="96" rx="4.5" ry="2.2" fill="#1e293b"/>
        <ellipse cx="51" cy="96" rx="4.5" ry="2.2" fill="#1e293b"/>
      </svg>`;
    }
    if (numero === 11) {
      return `<svg viewBox="0 0 80 112" class="naipe-svg">
        ${iconoEmblema}
        <path d="M22 68 Q26 52 46 54 L54 42 L62 46 L56 62 L58 92 H51 L49 74 L32 74 L28 92 H21 Z" fill="#92400e" stroke="#1e293b" stroke-width="1.3"/>
        <circle cx="40" cy="23" r="6" fill="#fed7aa" stroke="#1e293b" stroke-width="1.2"/>
        <path d="M34 20 Q40 14 46 20 Z" fill="${colorSec}" stroke="#1e293b" stroke-width="1"/>
        <path d="M33 29 H47 L49 54 H31 Z" fill="${colorTunica}" stroke="#1e293b" stroke-width="1.2"/>
        <path d="M38 54 L36 78 H43 L44 54 Z" fill="${colorSec}" stroke="#1e293b" stroke-width="1.1"/>
      </svg>`;
    }
    return `<svg viewBox="0 0 80 112" class="naipe-svg">
      ${iconoEmblema}
      <polygon points="37,16 40,10 43,14 46,10 49,16" fill="#facc15" stroke="#1e293b" stroke-width="1.1"/>
      <circle cx="43" cy="24" r="6.5" fill="#fed7aa" stroke="#1e293b" stroke-width="1.2"/>
      <path d="M38 27 Q43 34 48 27" fill="#e2e8f0" stroke="#1e293b" stroke-width="1"/>
      <path d="M31 31 H55 L52 41 H34 Z" fill="#f8fafc" stroke="#1e293b" stroke-width="1.1"/>
      <path d="M32 41 H54 L60 94 H26 Z" fill="${colorTunica}" stroke="#1e293b" stroke-width="1.4"/>
      <path d="M40 41 H46 L48 94 H38 Z" fill="${colorSec}" stroke="#1e293b" stroke-width="1"/>
      <ellipse cx="36" cy="96" rx="4.5" ry="2" fill="#1e293b"/>
      <ellipse cx="50" cy="96" rx="4.5" ry="2" fill="#1e293b"/>
    </svg>`;
  }

  const layouts = {
    2: [[40, 30, 1.15, 0], [40, 82, 1.15, 180]],
    3: [[27, 28, 1.05, 0], [53, 56, 1.05, 0], [27, 84, 1.05, 180]],
    4: [[26, 28, 1.0, 0], [54, 28, 1.0, 0], [26, 84, 1.0, 180], [54, 84, 1.0, 180]],
    5: [[26, 27, 0.95, 0], [54, 27, 0.95, 0], [40, 56, 1.05, palo === 'espada' || palo === 'basto' ? 90 : 0], [26, 85, 0.95, 180], [54, 85, 0.95, 180]],
    6: [[26, 26, 0.92, 0], [54, 26, 0.92, 0], [26, 56, 0.92, 0], [54, 56, 0.92, 0], [26, 86, 0.92, 180], [54, 86, 0.92, 180]],
    7: [[26, 25, 0.88, 0], [54, 25, 0.88, 0], [40, 41, 0.88, palo === 'espada' || palo === 'basto' ? 90 : 0], [26, 57, 0.88, 0], [54, 57, 0.88, 0], [26, 87, 0.88, 180], [54, 87, 0.88, 180]]
  };

  const items = layouts[numero] || [[40, 56, 1, 0]];
  const svgInner = items.map(([x, y, sc, rot]) => obtenerIconoPalo(palo, x, y, sc, rot)).join('');
  return `<svg viewBox="0 0 80 112" class="naipe-svg">${svgInner}</svg>`;
}

function crearElementoCartaHTML(carta) {
  if (carta.bocaAbajo) {
    return `
      <div class="naipe-borde-exterior naipe-reverso-corte">
        <div class="reverso-corte-interno">
          <span>✂️</span>
          <small>CORTE</small>
        </div>
      </div>
    `;
  }

  return `
    <div class="naipe-borde-exterior pinta-${carta.palo}">
      <div class="naipe-esquina-sup">
        <span class="naipe-num">${carta.numero}</span>
      </div>
      <div class="naipe-centro">
        ${obtenerSVGNaipesEspanol(carta.numero, carta.palo)}
      </div>
      <div class="naipe-esquina-inf">
        <span class="naipe-num">${carta.numero}</span>
      </div>
    </div>
  `;
}

function renderizarTablaPuntos(jugadores, limitePuntos) {
  const cont = document.getElementById('tabla-puntos-chinchon');
  document.getElementById('lbl-limite-puntos').textContent = `LÍMITE ${limitePuntos || 100} PTS`;
  if (!cont) return;

  if (!jugadores || jugadores.length === 0) {
    cont.innerHTML = '<div class="fila-vacia">Sin jugadores</div>';
    return;
  }

  cont.innerHTML = jugadores.map(j => {
    const pts = j.puntos || 0;
    const pct = Math.min(100, Math.round((pts / (limitePuntos || 100)) * 100));
    const selectorBot = j.esBot ? `
      <select
        class="select-bot-fila"
        onchange="cambiarDificultadBot('${j.usuario.replace(/'/g, "\'")}', this.value)"
        title="Cambiar dificultad de ${j.usuario}"
      >
        <option value="facil" ${j.dificultad === 'facil' ? 'selected' : ''}>Fácil</option>
        <option value="normal" ${(!j.dificultad || j.dificultad === 'normal') ? 'selected' : ''}>Normal</option>
        <option value="dificil" ${j.dificultad === 'dificil' ? 'selected' : ''}>Difícil</option>
      </select>
    ` : '';

    return `
      <div class="fila-jugador-pts ${j.eliminado ? 'eliminado' : ''}">
        <div class="fila-pts-top">
          <span class="nombre-pts">${j.usuario}</span>
          <div class="fila-pts-derecha">
            ${selectorBot}
            <span class="valor-pts">${pts} / ${limitePuntos || 100}</span>
          </div>
        </div>
        <div class="barra-pts-bg">
          <div class="barra-pts-fill" style="width: ${pct}%"></div>
        </div>
        <div class="fila-pts-btns">
          <button class="btn-fosforo" onclick="modificarPuntos('${j.usuario.replace(/'/g, "\'")}', 5)" title="+5 pts">+5</button>
          <button class="btn-fosforo" onclick="modificarPuntos('${j.usuario.replace(/'/g, "\'")}', 1)" title="+1 pt">+1</button>
          <button class="btn-fosforo" onclick="modificarPuntos('${j.usuario.replace(/'/g, "\'")}', -1)" title="-1 pt">−1</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderizarRazonamientoBots(lista) {
  const cont = document.getElementById('lista-razonamiento-bots');
  const badge = document.getElementById('contador-razonamientos');
  if (!cont) return;

  const items = Array.isArray(lista) ? lista : [];
  if (badge) badge.textContent = String(items.length);

  if (items.length === 0) {
    cont.innerHTML = '<div class="razonamiento-vacio">Todavía no hubo jugadas de bots en esta ronda.</div>';
    return;
  }

  cont.innerHTML = items.slice(0, 8).map(item => {
    const difClase = `dif-${item.dificultad || 'normal'}`;
    const pasosHtml = Array.isArray(item.pasos)
      ? item.pasos.map(p => `<li>${p}</li>`).join('')
      : '';

    return `
      <div class="tarjeta-razonamiento ${difClase}">
        <div class="razonamiento-top">
          <span class="razonamiento-bot">${item.bot} · ${item.etapa}</span>
          <span class="razonamiento-dif-tag ${difClase}">${item.dificultadLabel || 'Normal'}</span>
        </div>
        <div class="razonamiento-decision">${item.decision}</div>
        <ul class="razonamiento-pasos">${pasosHtml}</ul>
      </div>
    `;
  }).join('');
}

async function autenticar(tipo) {
  const usuario = document.getElementById('auth-usuario').value.trim();
  const clave = document.getElementById('auth-clave').value.trim();
  const sala = document.getElementById('auth-sala').value.trim() || 'mesa1';
  const maxJugadores = document.getElementById('auth-modo').value;
  const limitePuntos = document.getElementById('auth-limite').value;
  const errorLbl = document.getElementById('auth-error');

  try {
    const res = await fetch(`/api/${tipo}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario, clave })
    });
    const data = await res.json();

    if (!res.ok) {
      errorLbl.textContent = data.error;
      return;
    }

    miUsuario = data.usuario;
    miSala = sala;

    document.getElementById('auth-screen').classList.add('hidden');
    document.getElementById('game-screen').classList.remove('hidden');
    document.getElementById('lbl-usuario').textContent = miUsuario;
    document.getElementById('lbl-sala').textContent = miSala;

    socket.emit('unirse_sala', { salaId: miSala, usuario: miUsuario, maxJugadores, limitePuntos });
  } catch (err) {
    errorLbl.textContent = 'Error de conexión con el servidor.';
  }
}

function mostrarAviso(texto) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = texto;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2500);
}

function detenerTemporizadorPozo() {
  if (intervaloContadorPozo) {
    clearInterval(intervaloContadorPozo);
    intervaloContadorPozo = null;
  }
  const badge = document.getElementById('pozo-temporizador');
  if (badge) badge.classList.add('hidden');
}

function iniciarTemporizadorPozo(duracionMs = 3000) {
  detenerTemporizadorPozo();
  const badge = document.getElementById('pozo-temporizador');
  if (!badge) return;

  let restante = Math.ceil(duracionMs / 1000);
  badge.textContent = `${restante}s`;
  badge.classList.remove('hidden');

  intervaloContadorPozo = setInterval(() => {
    restante--;
    if (restante <= 0) {
      detenerTemporizadorPozo();
    } else {
      badge.textContent = `${restante}s`;
    }
  }, 1000);
}

function generarDesplazamientoEscalonado(indice, seedBase = 0) {
  const saltosX = [-18, 16, -12, 22, -24, 14, -8, 20];
  const saltosY = [-14, -10, -20, -8, -16, -22, -12, -18];
  const rotaciones = [-13, 11, -8, 15, -16, 9, -6, 14];

  const idx = Math.abs(indice + seedBase);
  const dx = saltosX[idx % saltosX.length] + ((idx % 3) - 1) * 4;
  const dy = saltosY[idx % saltosY.length] - Math.min(28, (indice % 6) * 3);
  const rot = rotaciones[idx % rotaciones.length];

  return { dx, dy, rot };
}

function renderizarPozoEscalonado(cartasPozo) {
  const contCartas = document.getElementById('pozo-cartas-apiladas');
  const vacioEl = document.getElementById('pozo-vacio-placeholder');
  if (!contCartas || !vacioEl) return;

  if (!Array.isArray(cartasPozo) || cartasPozo.length === 0) {
    contCartas.innerHTML = '';
    vacioEl.classList.remove('hidden');
    return;
  }

  vacioEl.classList.add('hidden');

  const visibles = cartasPozo.slice(-7);
  contCartas.innerHTML = visibles.map((carta, idx) => {
    const esUltima = idx === visibles.length - 1;
    const { dx, dy, rot } = esUltima
      ? { dx: 0, dy: 0, rot: carta.bocaAbajo ? -4 : 2 }
      : generarDesplazamientoEscalonado(idx, carta.numero || idx);

    const claseExtra = [
      'carta-espanola',
      'carta-pozo-escalonada',
      carta.palo ? `palo-${carta.palo}` : '',
      carta.bocaAbajo ? 'carta-pozo-corte' : '',
      esUltima ? 'carta-pozo-cima' : 'carta-pozo-anterior'
    ].filter(Boolean).join(' ');

    return `
      <div
        class="${claseExtra}"
        style="--pozo-x: ${dx}px; --pozo-y: ${dy}px; --pozo-rot: ${rot}deg; z-index: ${idx + 1};"
      >
        ${crearElementoCartaHTML(carta)}
      </div>
    `;
  }).join('');
}

socket.on('aviso_juego', mostrarAviso);

socket.on('razonamiento_bot', (entrada) => {
  if (!entrada) return;
  razonamientosBot = [entrada, ...razonamientosBot.filter(r => r.id !== entrada.id)].slice(0, 25);
  renderizarRazonamientoBots(razonamientosBot);
});

socket.on('estado_sala', ({
  jugadores,
  maxJugadores,
  limitePuntos,
  turnoActual: turno,
  faseTurno: fase,
  transicionDescarte: enTransicion,
  manoActiva: activa,
  mazoCantidad,
  pozoCartas,
  pozoCantidad,
  razonamientosBot: historialBots
}) => {
  turnoActual = turno || '';
  faseTurno = fase || 'robar';
  transicionDescarte = !!enTransicion;
  manoActiva = !!activa;
  ultimoEstadoJugadores = jugadores || [];

  if (Array.isArray(historialBots)) {
    razonamientosBot = historialBots;
    renderizarRazonamientoBots(razonamientosBot);
  }

  if (Array.isArray(pozoCartas)) {
    pozoHistorialVisual = pozoCartas;
    renderizarPozoEscalonado(pozoHistorialVisual);
  }

  renderizarTablaPuntos(jugadores, limitePuntos);

  document.getElementById('mazo-contador').textContent = mazoCantidad ?? 0;
  document.getElementById('pozo-contador').textContent = pozoCantidad ?? 0;

  const listaDiv = document.getElementById('lista-jugadores');
  listaDiv.innerHTML = jugadores.map(j => {
    const difTexto = j.esBot ? ` [${j.dificultadLabel || 'Normal'}]` : '';
    return `<span class="badge-equipo eq-${j.equipo}">${j.usuario}${difTexto} (${j.puntos || 0} pts)</span>`;
  }).join(' ') + ` <small>(${jugadores.length}/${maxJugadores})</small>`;

  const turnoDiv = document.getElementById('turno-indicador');
  const esMiTurno = turnoActual && turnoActual === miUsuario && !transicionDescarte;
  turnoDiv.classList.toggle('mi-turno', !!esMiTurno);

  if (!turnoActual) {
    turnoDiv.textContent = 'Presioná "Repartir Cartas" para comenzar';
  } else if (transicionDescarte) {
    turnoDiv.textContent = 'Mostrando descarte en el pozo (3s) antes del siguiente turno...';
  } else if (esMiTurno) {
    turnoDiv.textContent = faseTurno === 'robar'
      ? '¡Es tu turno! Robá del Mazo o del Pozo'
      : '¡Es tu turno! Descartá una carta o Cerrá la ronda';
  } else {
    turnoDiv.textContent = `Turno actual: ${turnoActual} (${faseTurno === 'robar' ? 'robando' : 'descartando'})`;
  }

  renderizarMisCartas();
});

function agregarBot() {
  const selectDif = document.getElementById('select-dificultad-nuevo-bot');
  const dificultad = selectDif ? selectDif.value : 'normal';
  socket.emit('agregar_bot', { salaId: miSala, dificultad });
}

function cambiarDificultadBot(usuarioBot, dificultad) {
  socket.emit('cambiar_dificultad_bot', { salaId: miSala, usuarioBot, dificultad });
}

function quitarBots() {
  socket.emit('quitar_bots', miSala);
}

function repartirCartas() {
  cartaSeleccionadaIdx = null;
  socket.emit('repartir', miSala);
}

function robarCarta(origen) {
  if (!manoActiva) {
    mostrarAviso('Primero presioná "Repartir Cartas".');
    return;
  }
  if (transicionDescarte) {
    mostrarAviso('Esperá 3 segundos a que pase el descarte del pozo.');
    return;
  }
  if (turnoActual !== miUsuario) {
    mostrarAviso(`No es tu turno. Juega ${turnoActual}.`);
    return;
  }
  socket.emit('robar_carta', { origen });
}

function ordenarMano(criterio) {
  const ordenSec = [1, 2, 3, 4, 5, 6, 7, 10, 11, 12];
  if (criterio === 'num') {
    misCartas.sort((a, b) => ordenSec.indexOf(a.numero) - ordenSec.indexOf(b.numero) || a.palo.localeCompare(b.palo));
  } else {
    misCartas.sort((a, b) => a.palo.localeCompare(b.palo) || ordenSec.indexOf(a.numero) - ordenSec.indexOf(b.numero));
  }
  cartaSeleccionadaIdx = null;
  renderizarMisCartas();
}

socket.on('tus_cartas', (payload) => {
  misCartas = payload.cartas || [];
  misJuegosIds = new Set(payload.juegosDetectados ? payload.juegosDetectados.flatMap(j => j.cartas) : []);
  cartaSeleccionadaIdx = null;
  document.getElementById('mi-puntos-sueltos').textContent = misCartas.length
    ? `${payload.puntosSueltos ?? 0} pts${payload.tieneChinchon ? ' · ¡CHINCHÓN!' : ''}`
    : '--';
  renderizarMisCartas();
});

socket.on('limpiar_mesa', (payload = {}) => {
  detenerTemporizadorPozo();
  pozoHistorialVisual = payload.cartaInicialPozo ? [payload.cartaInicialPozo] : [];
  renderizarPozoEscalonado(pozoHistorialVisual);
  razonamientosBot = [];
  renderizarRazonamientoBots(razonamientosBot);
  limpiarCantos();
});

function renderizarMisCartas() {
  const contenedor = document.getElementById('mis-cartas');
  contenedor.innerHTML = '';
  const miTurno = turnoActual === miUsuario && !transicionDescarte;

  misCartas.forEach((carta, index) => {
    const div = document.createElement('div');
    const enJuego = misJuegosIds.has(carta.id);
    const seleccionada = cartaSeleccionadaIdx === index;
    div.className = `carta-espanola palo-${carta.palo}${enJuego ? ' en-juego' : ''}${seleccionada ? ' seleccionada' : ''}${miTurno ? '' : ' bloqueada'}`;
    div.innerHTML = crearElementoCartaHTML(carta);
    div.onclick = () => clickEnCarta(index);
    contenedor.appendChild(div);
  });
}

function clickEnCarta(index) {
  if (transicionDescarte) {
    mostrarAviso('Esperá 3 segundos a que termine la pausa del descarte.');
    return;
  }
  if (turnoActual !== miUsuario) {
    mostrarAviso(turnoActual ? `No es tu turno, juega ${turnoActual}.` : 'Todavía no empezó la mano.');
    return;
  }

  if (cartaSeleccionadaIdx === index) {
    if (faseTurno === 'descartar') {
      const carta = misCartas[index];
      cartaSeleccionadaIdx = null;
      socket.emit('descartar_carta', { carta });
    } else {
      mostrarAviso('Primero robá una carta del Mazo o del Pozo.');
    }
  } else {
    cartaSeleccionadaIdx = index;
    renderizarMisCartas();
  }
}

function descartarSeleccionada() {
  if (transicionDescarte) {
    mostrarAviso('Esperá 3 segundos a que termine la pausa del descarte.');
    return;
  }
  if (turnoActual !== miUsuario) {
    mostrarAviso('No es tu turno.');
    return;
  }
  if (faseTurno !== 'descartar') {
    mostrarAviso('Primero tenés que robar una carta.');
    return;
  }
  if (cartaSeleccionadaIdx === null || !misCartas[cartaSeleccionadaIdx]) {
    mostrarAviso('Seleccioná una carta de tu mano para descartar.');
    return;
  }
  const carta = misCartas[cartaSeleccionadaIdx];
  cartaSeleccionadaIdx = null;
  socket.emit('descartar_carta', { carta });
}

function cerrarRonda() {
  if (!manoActiva) {
    mostrarAviso('No hay una ronda activa.');
    return;
  }
  if (turnoActual !== miUsuario) {
    mostrarAviso('Solo podés cerrar en tu turno.');
    return;
  }
  const cartaDescarte = cartaSeleccionadaIdx !== null ? misCartas[cartaSeleccionadaIdx] : null;
  socket.emit('cerrar_ronda', { cartaDescarte });
}

socket.on('carta_tirada', ({ carta, duracionMs, esCorte }) => {
  if (!carta) return;
  const existente = pozoHistorialVisual.find(c => c.id === carta.id && c.bocaAbajo === !!carta.bocaAbajo);
  if (!existente) {
    pozoHistorialVisual.push(carta);
  }
  renderizarPozoEscalonado(pozoHistorialVisual);

  if (esCorte) {
    detenerTemporizadorPozo();
  } else if (duracionMs) {
    iniciarTemporizadorPozo(duracionMs);
  }
});

socket.on('corte_pozo', ({ carta }) => {
  detenerTemporizadorPozo();
  if (carta && pozoHistorialVisual.length > 0) {
    pozoHistorialVisual[pozoHistorialVisual.length - 1] = { ...pozoHistorialVisual[pozoHistorialVisual.length - 1], bocaAbajo: true };
    renderizarPozoEscalonado(pozoHistorialVisual);
  }
});

const DURACION_CANTO = 5;

function limpiarCantos() {
  const cont = document.getElementById('cantos-container');
  cont.querySelectorAll('.canto-banner').forEach(b => clearInterval(b._timer));
  cont.innerHTML = '';
}

function mostrarCanto(texto) {
  const cont = document.getElementById('cantos-container');
  const banner = document.createElement('div');
  banner.className = 'canto-banner canto-si';

  const spanTexto = document.createElement('span');
  spanTexto.className = 'canto-texto';
  spanTexto.textContent = texto;

  const contador = document.createElement('span');
  contador.className = 'canto-contador';
  contador.textContent = DURACION_CANTO;

  const barra = document.createElement('span');
  barra.className = 'canto-barra';
  barra.style.animationDuration = `${DURACION_CANTO}s`;

  banner.append(spanTexto, contador, barra);
  cont.appendChild(banner);

  while (cont.children.length > 3) {
    clearInterval(cont.firstChild._timer);
    cont.firstChild.remove();
  }

  let restante = DURACION_CANTO;
  banner._timer = setInterval(() => {
    restante--;
    if (restante <= 0) {
      clearInterval(banner._timer);
      banner.remove();
    } else {
      contador.textContent = restante;
    }
  }, 1000);
}

socket.on('canto_anunciado', ({ usuario, canto }) => {
  mostrarCanto(`${usuario}: ${canto}`);
});

function modificarPuntos(usuario, delta) {
  socket.emit('modificar_puntos_jugador', { salaId: miSala, usuario, delta });
}

function enviarChat(e) {
  e.preventDefault();
  const input = document.getElementById('chat-input');
  const texto = input.value.trim();
  if (!texto) return;
  socket.emit('chat_enviar', { salaId: miSala, usuario: miUsuario, texto });
  input.value = '';
}

socket.on('chat_mensaje', ({ usuario, texto }) => {
  const caja = document.getElementById('chat-mensajes');
  const div = document.createElement('div');
  if (['Sistema', 'Árbitro', 'Bot'].includes(usuario)) {
    div.className = 'msg-sistema msg-efimero';
    div.textContent = `[${usuario}] ${texto}`;
  } else {
    div.className = 'msg msg-efimero';
    div.innerHTML = `<strong>${usuario}:</strong> ${texto}`;
  }
  caja.appendChild(div);
  caja.scrollTop = caja.scrollHeight;

  setTimeout(() => div.classList.add('msg-saliendo'), 9200);
  setTimeout(() => div.remove(), 10000);
});

async function toggleVoz() {
  const btn = document.getElementById('btn-voz');
  const estado = document.getElementById('voz-estado');

  if (!microfonoActivo) {
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      microfonoActivo = true;
      btn.textContent = '🎙️ Silenciar Micrófono';
      btn.className = 'btn-voz-on';
      estado.textContent = 'Micrófono activo y transmitiendo';
      iniciarConexionVoz(true);
    } catch (err) {
      alert('No se pudo acceder al micrófono. Verificá los permisos del navegador.');
    }
  } else {
    localStream.getTracks().forEach(track => track.stop());
    microfonoActivo = false;
    btn.textContent = '🔇 Activar Micrófono';
    btn.className = 'btn-voz-off';
    estado.textContent = 'Micrófono silenciado';
  }
}

function crearPeerConnection() {
  peerConnection = new RTCPeerConnection(rtcConfig);

  if (localStream) {
    localStream.getTracks().forEach(track => peerConnection.addTrack(track, localStream));
  }

  peerConnection.ontrack = (event) => {
    const audioRemoto = document.getElementById('audio-remoto');
    audioRemoto.srcObject = event.streams[0];
    document.getElementById('voz-estado').textContent = '🔊 Audio conectado';
  };

  peerConnection.onicecandidate = (event) => {
    if (event.candidate) {
      socket.emit('webrtc_signal', { salaId: miSala, signal: { candidate: event.candidate } });
    }
  };
}

async function iniciarConexionVoz(esIniciador) {
  crearPeerConnection();
  if (esIniciador) {
    const offer = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offer);
    socket.emit('webrtc_signal', { salaId: miSala, signal: { sdp: peerConnection.localDescription } });
  }
}

socket.on('webrtc_nuevo_par', () => {
  if (microfonoActivo) iniciarConexionVoz(true);
});

socket.on('webrtc_signal', async (signal) => {
  if (!peerConnection) crearPeerConnection();

  if (signal.sdp) {
    await peerConnection.setRemoteDescription(new RTCSessionDescription(signal.sdp));
    if (signal.sdp.type === 'offer') {
      const answer = await peerConnection.createAnswer();
      await peerConnection.setLocalDescription(answer);
      socket.emit('webrtc_signal', { salaId: miSala, signal: { sdp: peerConnection.localDescription } });
    }
  } else if (signal.candidate) {
    await peerConnection.addIceCandidate(new RTCIceCandidate(signal.candidate));
  }
});
