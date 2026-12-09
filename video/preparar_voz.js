// Toma UNA grabación con todo el guion leído de corrido y la deja lista para editar.js:
//   node preparar_voz.js "ruta/al/audio.ogg"
//
// 1. Transcribe el audio en la PC con whisper.cpp (herramientas/) para saber qué se dice y cuándo.
// 2. Ubica dónde empieza cada bloque del guion (por sus primeras palabras) y ajusta el corte
//    a la pausa más cercana, para no cortar ninguna palabra.
// 3. Acorta las pausas internas muy largas (> 1 s) a 0.6 s.
// 4. Limpia la voz: quita graves de ruido, reduce el ruido de fondo, comprime suave y
//    normaliza el volumen (-16 LUFS, estándar para video).
// 5. Escribe voz/01.wav … voz/07.wav (y voz/.preparada para que editar.js no la procese otra vez).
const fs = require("fs");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");
const ffmpeg = require("ffmpeg-static");

const DIR = __dirname;
const TRABAJO = path.join(DIR, "salida", "transcripcion");
const VOZ = path.join(DIR, "voz");
const WHISPER = path.join(DIR, "herramientas", "whisper", "Release", "whisper-cli.exe");
const MODELO = path.join(DIR, "herramientas", "modelos", "ggml-base.bin");
const guion = JSON.parse(fs.readFileSync(path.join(DIR, "guion.json"), "utf8"));

const ENTRADA = process.argv[2];
if (!ENTRADA || !fs.existsSync(ENTRADA)) {
  console.error('Uso: node preparar_voz.js "ruta/al/audio"');
  process.exit(1);
}

const PAUSA_MAX = 1.0;     // pausas internas más largas que esto se acortan…
const PAUSA_NUEVA = 0.6;   // …a esta duración
const ANTES = 0.12, DESPUES = 0.2; // margen de silencio al inicio y al final de cada bloque

const ff = (args) => execFileSync(ffmpeg, args, { stdio: ["ignore", "pipe", "pipe"] }).toString();
const ffStderr = (args) => spawnSync(ffmpeg, args, { encoding: "utf8" }).stderr; // ffmpeg informa por stderr
const norm = (w) => w.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zñ0-9]/g, "");

fs.mkdirSync(TRABAJO, { recursive: true });
fs.mkdirSync(VOZ, { recursive: true });

// ------------------------------------------------------------------ 1. limpieza
// Se limpia primero el audio completo para que todos los bloques suenen igual.
// Ojo: NO se usa un normalizador dinámico (loudnorm), porque sube las pausas y con ellas el ruido.
const limpio = path.join(TRABAJO, "voz_limpia.wav");
const procesada = path.join(TRABAJO, "voz_procesada.wav");
ff(["-y", "-loglevel", "error", "-i", ENTRADA, "-af", [
  "aformat=sample_rates=48000:channel_layouts=mono",
  "highpass=f=85",                        // ruido grave (golpes, aire, zumbido)
  "lowpass=f=11000",
  "afftdn=nr=15:nf=-60:tn=1",            // reducción de ruido de fondo (sigue al ruido)
  "agate=threshold=0.008:ratio=3:range=0.1:attack=5:release=250", // baja ~20 dB lo que queda en las pausas
  "acompressor=threshold=-20dB:ratio=2.5:attack=8:release=150",    // voz más pareja
].join(","), "-c:a", "pcm_s16le", procesada]);
// Ganancia fija para llegar a -16 LUFS (estándar de video) + limitador para que nada sature
const medida = ffStderr(["-hide_banner", "-i", procesada, "-af", "ebur128=framelog=quiet", "-f", "null", "-"]);
const integrado = +medida.match(/I:\s+(-?[\d.]+) LUFS/g).pop().match(/-?[\d.]+/)[0];
const ganancia = -16 - integrado;
ff(["-y", "-loglevel", "error", "-i", procesada, "-af", `volume=${ganancia.toFixed(2)}dB,alimiter=limit=0.84:attack=3:release=60:level=disabled`,
  "-c:a", "pcm_s16le", limpio]);
console.log(`Limpieza: volumen original ${integrado.toFixed(1)} LUFS → -16 LUFS (ganancia ${ganancia.toFixed(1)} dB)`);

// ------------------------------------------------------------------ 2. transcripción (en la PC)
const wav16 = path.join(TRABAJO, "voz16k.wav");
ff(["-y", "-loglevel", "error", "-i", limpio, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav16]);
execFileSync(WHISPER, ["-m", MODELO, "-l", "es", "-f", wav16, "-ml", "1", "-sow", "-ocsv", "-of", path.join(TRABAJO, "palabras"),
  "--prompt", "Simulador de Servidor de Descargas, hilos, threading.Lock, mutex, sección crítica, slots, sincronización."],
{ stdio: ["ignore", "pipe", "pipe"] });
const palabras = fs.readFileSync(path.join(TRABAJO, "palabras.csv"), "utf8").trim().split(/\r?\n/).slice(1)
  .map((l) => l.match(/^(\d+),(\d+),"(.*)"$/)).filter((m) => m && norm(m[3]))
  .map((m) => ({ t: +m[1] / 1000, fin: +m[2] / 1000, w: norm(m[3]) }));

// ------------------------------------------------------------------ 3. pausas (silencios reales)
// Se detectan sobre la grabación original (mismos tiempos; el nivel de las pausas no fue alterado)
const salidaSil = ffStderr(["-hide_banner", "-i", ENTRADA, "-af", "silencedetect=noise=-42dB:d=0.3", "-f", "null", "-"]);
const silencios = [];
let ini = null;
for (const l of salidaSil.split(/\r?\n/)) {
  let m = l.match(/silence_start: ([\d.]+)/);
  if (m) ini = +m[1];
  m = l.match(/silence_end: ([\d.]+)/);
  if (m && ini !== null) {
    const fin = +m[1];
    const previo = silencios[silencios.length - 1];
    if (previo && ini - previo.fin < 0.08) previo.fin = fin; // une silencios casi pegados
    else silencios.push({ ini, fin });
    ini = null;
  }
}
const total = +require("child_process").execFileSync(require("ffprobe-static").path,
  ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", limpio]).toString().trim();

// ------------------------------------------------------------------ 4. dónde empieza cada bloque
// Alineación palabra por palabra del guion completo contra la transcripción (como un "diff"):
// tolera palabras mal transcritas (p. ej. "Antoni" por "Anthony") y palabras de más o de menos.
function parecidas(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 3) return false;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length] <= Math.max(1, Math.floor(Math.max(a.length, b.length) / 3));
}
const guionPalabras = [];
const primeraDelBloque = [];
for (const b of guion.bloques) {
  primeraDelBloque.push(guionPalabras.length);
  for (const w of b.texto.split(/\s+/).map(norm)) guionPalabras.push(w); // una entrada por palabra del guion
}
const G = guionPalabras.length, P = palabras.length;
const L = Array.from({ length: G + 1 }, () => new Int16Array(P + 1));
for (let i = G - 1; i >= 0; i--)
  for (let j = P - 1; j >= 0; j--)
    L[i][j] = parecidas(guionPalabras[i], palabras[j].w) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
const pareja = new Array(G).fill(-1);
for (let i = 0, j = 0; i < G && j < P;) {
  if (parecidas(guionPalabras[i], palabras[j].w) && L[i][j] === L[i + 1][j + 1] + 1) { pareja[i] = j; i++; j++; }
  else if (L[i + 1][j] >= L[i][j + 1]) i++;
  else j++;
}
const alineadas = pareja.filter((x) => x >= 0).length;
console.log(`Alineación: ${alineadas} de ${G} palabras del guion encontradas en el audio`);

// Momento en que se dice cada palabra del guion. Si Whisper la marcó dentro de una pausa,
// se mueve al final de la pausa (ahí empieza de verdad a sonar). Las no encontradas se interpolan.
const enPausa = (t) => silencios.find((s) => s.ini <= t && t < s.fin);
const tPalabra = pareja.map((j) => (j < 0 ? null : (enPausa(palabras[j].t) ? enPausa(palabras[j].t).fin : palabras[j].t)));
for (let i = 0; i < G; i++) {
  if (tPalabra[i] !== null) continue;
  let k = i;
  while (k < G && tPalabra[k] === null) k++;
  const a = i > 0 ? tPalabra[i - 1] : 0, b = k < G ? tPalabra[k] : a + 0.4 * (k - i);
  for (let m = i; m < k; m++) tPalabra[m] = a + ((b - a) * (m - i + 1)) / (k - i + 1);
}
for (let i = 1; i < G; i++) tPalabra[i] = Math.max(tPalabra[i], tPalabra[i - 1]);

const inicios = [null];
for (let b = 1; b < guion.bloques.length; b++) {
  // primera palabra del bloque que se encontró en el audio (normalmente la primera)
  let k = primeraDelBloque[b];
  while (k < G && pareja[k] < 0) k++;
  if (k >= G || k - primeraDelBloque[b] > 3) throw new Error(`No encontré el comienzo del bloque ${guion.bloques[b].id} en el audio`);
  const p = palabras[pareja[k]];
  // Whisper puede marcar la palabra hasta ~1 s antes o después: entre las pausas cercanas a esa
  // palabra se elige la más larga (entre bloques se respira más que entre frases).
  const anterior = inicios[b - 1] ? inicios[b - 1].fin : 0;
  const pausa = silencios
    .filter((s) => s.fin > anterior + 1 && s.ini <= p.t + 0.7 && s.fin >= p.t - 1.2)
    .sort((x, y) => (y.fin - y.ini) - (x.fin - x.ini))[0];
  console.log(`   bloque ${guion.bloques[b].id}: «${p.w}» ≈ ${p.t.toFixed(2)} s → pausa ${pausa ? pausa.ini.toFixed(2) + "–" + pausa.fin.toFixed(2) : "?"}`);
  if (!pausa) throw new Error(`No hay una pausa antes del bloque ${guion.bloques[b].id}`);
  inicios.push(pausa);
}

const cortes = guion.bloques.map((b, i) => {
  const desde = i === 0 ? Math.max((silencios[0] && silencios[0].ini < 0.05 ? silencios[0].fin : 0) - ANTES, 0) : inicios[i].fin - ANTES;
  const hasta = i + 1 < guion.bloques.length ? inicios[i + 1].ini + DESPUES
    : Math.min((silencios.filter((s) => s.fin >= total - 0.05).pop() || { ini: total }).ini + DESPUES, total);
  return { id: b.id, desde, hasta };
});

// ------------------------------------------------------------------ 5. cortar, acortar pausas largas y guardar
for (const f of fs.readdirSync(VOZ)) fs.rmSync(path.join(VOZ, f));
let ahorro = 0;
const informe = [];
cortes.forEach((c, n) => {
  // tramos de voz a conservar dentro del bloque
  const largas = silencios.filter((s) => s.ini > c.desde + 0.05 && s.fin < c.hasta - 0.05 && s.fin - s.ini > PAUSA_MAX);
  const tramos = [];
  let t = c.desde;
  for (const s of largas) {
    tramos.push([t, s.ini + PAUSA_NUEVA / 2]);
    t = s.fin - PAUSA_NUEVA / 2;
    ahorro += s.fin - s.ini - PAUSA_NUEVA;
  }
  tramos.push([t, c.hasta]);
  const filtro = tramos.map(([a, b], i) => `[0:a]atrim=${a.toFixed(3)}:${b.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.015,afade=t=out:st=${Math.max(b - a - 0.015, 0).toFixed(3)}:d=0.015[p${i}]`).join(";")
    + `;${tramos.map((_, i) => `[p${i}]`).join("")}concat=n=${tramos.length}:v=0:a=1[o]`;
  const salida = path.join(VOZ, `${c.id}.wav`);
  ff(["-y", "-loglevel", "error", "-i", limpio, "-filter_complex", filtro, "-map", "[o]", "-c:a", "pcm_s16le", salida]);
  const dur = tramos.reduce((a, [x, y]) => a + (y - x), 0);
  const texto = palabras.filter((p) => p.t >= c.desde && p.t < c.hasta).map((p) => p.w).join(" ");
  // tiempos de cada palabra dentro de este audio (descontando las pausas acortadas)
  const local = (t) => Math.min(Math.max(t - c.desde -
    largas.filter((p) => p.fin <= t).reduce((a, p) => a + (p.fin - p.ini - PAUSA_NUEVA), 0), 0), dur);
  const hastaPalabra = n + 1 < guion.bloques.length ? primeraDelBloque[n + 1] : G;
  const tiempos = tPalabra.slice(primeraDelBloque[n], hastaPalabra).map((t) => +local(t).toFixed(2));
  informe.push({ ...c, duracion: +dur.toFixed(2), pausas_acortadas: largas.length, tiempos, transcripcion: texto });
  console.log(`${c.id}: ${c.desde.toFixed(2)}–${c.hasta.toFixed(2)} s → ${dur.toFixed(1)} s (${largas.length} pausa(s) acortada(s))`);
});
fs.writeFileSync(path.join(VOZ, ".preparada"), JSON.stringify({ origen: path.basename(ENTRADA), bloques: informe }, null, 2));
console.log(`\n✔ voz/01.wav … voz/${cortes[cortes.length - 1].id}.wav listos · pausas largas recortadas: ${ahorro.toFixed(1)} s`);
