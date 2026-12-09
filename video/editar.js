// Arma el video final a partir de las tomas (grabar.js), las tarjetas, el guion y la voz.
//   node editar.js            -> salida/video_final.mp4 (+ salida/subtitulos.srt)
//
// - Si existe voz/01.m4a (o .mp3/.wav/.ogg/...), cada bloque dura lo que dura su audio.
//   Si no, usa la duración estimada del guion y el video sale sin voz (borrador).
// - Cada toma se recorta usando las marcas que dejó grabar.js y se acelera (o se congela
//   el último cuadro) para encajar exactamente con la duración del bloque.
// - Abajo hay una franja de 120 px con los subtítulos; arriba a la izquierda, la etiqueta de la versión.
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const ffmpeg = require("ffmpeg-static");
const ffprobe = require("ffprobe-static").path;

const DIR = __dirname;
const TOMAS = path.join(DIR, "salida", "tomas");
const TRABAJO = path.join(DIR, "salida", "trabajo");
const VOZ = process.env.VOZ_DIR || path.join(DIR, "voz");
let SALIDA = path.join(DIR, "salida", "video_final.mp4");
const guion = JSON.parse(fs.readFileSync(path.join(DIR, "guion.json"), "utf8"));

const FPS = 30;
const ANCHO = 1920, ALTO_VIDEO = 960, ALTO = 1080;
const BANDA = "0x1d2433";

// ------------------------------------------------------------------ qué se ve en cada bloque
// toma: archivo de salida/tomas; desde/hasta: segundos, "fin" o [marca, desplazamiento]
// img: tarjeta fija; parte: fracción del bloque que ocupa (el resto es para las tomas)
// ancla: frase del guion con la que debe empezar esa escena (si hay tiempos por palabra)
const RECETAS = {
  "01": [{ img: "tarjeta_titulo.png", parte: 1 }],
  "02": [{ toma: "interfaz", desde: 0, hasta: "fin", etiqueta: "Interfaz web · 4 versiones" }],
  "03": [{ toma: "basico-sin", desde: ["elegir", 0], hasta: ["resultado", 3.2], etiqueta: "Versión 1 · Básico SIN sincronización" }],
  "04": [{ toma: "basico-con", desde: ["elegir", 0], hasta: ["resultado", 3.2], etiqueta: "Versión 2 · Básico CON mutex (Lock)" }],
  "05": [
    { toma: "complejo-sin", desde: ["elegir", 0], hasta: ["resultado", 3.0], etiqueta: "Versión 3 · Complejo SIN sincronización" },
    { toma: "complejo-con", desde: ["resultado", 0.7], hasta: ["resultado", 3.4], etiqueta: "Versión 4 · Complejo CON mutex (Lock)", ancla: "Con el Lock" },
  ],
  "06": [
    { img: "tarjeta_codigo.png", parte: 0.62 },
    { toma: "comparar", desde: ["tabla", -0.9], hasta: "fin", etiqueta: "Comparación de las 4 versiones", ancla: "La comparación" },
  ],
  "07": [{ img: "tarjeta_cierre.png", parte: 1 }],
};

// ------------------------------------------------------------------ utilidades
const run = (bin, args, cwd = TRABAJO) => execFileSync(bin, args, { cwd, stdio: ["ignore", "pipe", "pipe"] }).toString();
const duracionDe = (archivo) =>
  parseFloat(run(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", archivo], DIR));
const palabras = (t) => t.split(/\s+/).filter(Boolean).length;
const f3 = (x) => x.toFixed(3);

function buscarVoz(id) {
  if (!fs.existsSync(VOZ)) return null;
  const a = fs.readdirSync(VOZ).find((f) => new RegExp(`^${id}\\.(m4a|mp3|wav|ogg|opus|aac|webm|flac)$`, "i").test(f));
  return a ? path.join(VOZ, a) : null;
}

/** Posición (en palabras) de una frase dentro del texto del bloque, o -1. */
function indiceDeFrase(texto, frase) {
  const n = (w) => w.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9ñ]/g, "");
  const t = texto.split(/\s+/).map(n), f = frase.split(/\s+/).map(n);
  for (let i = 0; i + f.length <= t.length; i++) if (f.every((w, j) => t[i + j] === w)) return i;
  return -1;
}

/** Tiempos de cada palabra del bloque (los deja preparar_voz.js en voz/.preparada). */
function tiemposDePalabras(id) {
  const archivo = path.join(VOZ, ".preparada");
  if (!fs.existsSync(archivo)) return null;
  const b = JSON.parse(fs.readFileSync(archivo, "utf8")).bloques.find((x) => x.id === id);
  return b && b.tiempos ? b.tiempos : null;
}

function marcasDe(toma) {
  return JSON.parse(fs.readFileSync(path.join(TOMAS, toma + ".json"), "utf8"));
}

function resolver(pos, info) {
  if (pos === "fin") return info.duracion;
  if (typeof pos === "number") return pos;
  const [marca, d] = pos;
  if (!(marca in info.marcas)) throw new Error(`Falta la marca "${marca}"`);
  return Math.min(Math.max(info.marcas[marca] + d, 0), info.duracion);
}

/** Parte un subtítulo largo en dos líneas de largo parecido (evita una palabra sola abajo). */
function balancear(texto) {
  if (texto.length <= 62) return texto;
  let mejor = -1;
  for (let i = 0; i < texto.length; i++) {
    if (texto[i] === " " && (mejor < 0 || Math.abs(i - texto.length / 2) < Math.abs(mejor - texto.length / 2))) mejor = i;
  }
  return texto.slice(0, mejor) + "\n" + texto.slice(mejor + 1);
}

/** Corta el texto en frases cortas y cada frase en líneas de ~60 caracteres (máx. 2). */
function trozos(texto) {
  const frases = texto.split(/(?<=[.?!])\s+/).flatMap((f) => (f.length > 120 ? f.split(/(?<=[,:;])\s+/) : [f]));
  const salida = [];
  for (const f of frases) {
    const lineas = [];
    let actual = "";
    for (const p of f.split(" ")) {
      if ((actual + " " + p).trim().length > 62) { lineas.push(actual.trim()); actual = p; }
      else actual += " " + p;
    }
    if (actual.trim()) lineas.push(actual.trim());
    for (let i = 0; i < lineas.length; i += 2) salida.push(balancear(lineas.slice(i, i + 2).join(" ")));
  }
  return salida;
}

function tiempoSrt(s) {
  const ms = Math.round(s * 1000);
  const h = String(Math.floor(ms / 3600000)).padStart(2, "0");
  const m = String(Math.floor(ms / 60000) % 60).padStart(2, "0");
  const ss = String(Math.floor(ms / 1000) % 60).padStart(2, "0");
  return `${h}:${m}:${ss},${String(ms % 1000).padStart(3, "0")}`;
}

// ------------------------------------------------------------------ un bloque
function renderBloque(b, inicioGlobal, srt) {
  const voz = buscarVoz(b.id);
  const PRE = 0.2, POST = 0.35;
  const habla = voz ? duracionDe(voz) : palabras(b.texto) / guion.palabras_por_segundo;
  const dur = +(habla + PRE + POST).toFixed(3);

  const receta = RECETAS[b.id];
  const tiempos = tiemposDePalabras(b.id);
  const segs = receta.map((s) => {
    if (s.img) return { ...s, natural: s.parte * dur };
    const info = marcasDe(s.toma);
    const desde = resolver(s.desde, info), hasta = resolver(s.hasta, info);
    return { ...s, desde, natural: hasta - desde };
  });

  // Inicio de cada escena. Por defecto: las tarjetas ocupan su "parte" y las tomas se reparten
  // el resto según su largo. Si la escena tiene "ancla" (una frase del guion) y conocemos el
  // momento exacto de cada palabra, la escena empieza justo cuando se dice esa frase.
  const tiempoImg = segs.filter((s) => s.img).reduce((a, s) => a + s.natural, 0);
  const naturalTomas = segs.filter((s) => s.toma).reduce((a, s) => a + s.natural, 0);
  const inicioSeg = [];
  let acum = 0;
  segs.forEach((s) => {
    inicioSeg.push(acum);
    acum += s.img ? s.natural : (s.natural / naturalTomas) * (dur - tiempoImg);
  });
  segs.forEach((s, i) => {
    if (i === 0 || !s.ancla || !tiempos) return;
    const k = indiceDeFrase(b.texto, s.ancla);
    if (k >= 0) inicioSeg[i] = Math.min(Math.max(PRE + tiempos[k] - 0.25, inicioSeg[i - 1] + 1), dur - 1);
  });

  const args = ["-y", "-loglevel", "error"];
  const filtros = [];
  const etiquetas = [];
  let velocidadMax = 1;
  segs.forEach((s, i) => {
    const largo = (i + 1 < segs.length ? inicioSeg[i + 1] : dur) - inicioSeg[i];
    if (s.img) {
      args.push("-loop", "1", "-framerate", String(FPS), "-t", f3(largo), "-i", path.join(TOMAS, s.img));
      filtros.push(`[${i}:v]scale=${ANCHO}:${ALTO_VIDEO},fps=${FPS},format=yuv420p,setsar=1,trim=duration=${f3(largo)},setpts=PTS-STARTPTS[s${i}]`);
    } else {
      // se acelera si no cabe; si sobra tiempo, se congela su último cuadro
      const velocidad = Math.max(s.natural / largo, 1);
      velocidadMax = Math.max(velocidadMax, velocidad);
      args.push("-ss", f3(s.desde), "-t", f3(s.natural), "-i", path.join(TOMAS, s.toma + ".mp4"));
      filtros.push(`[${i}:v]setpts=(PTS-STARTPTS)/${velocidad.toFixed(4)},fps=${FPS},scale=${ANCHO}:${ALTO_VIDEO},format=yuv420p,setsar=1,` +
        `tpad=stop_mode=clone:stop_duration=${f3(largo + 0.2)},trim=duration=${f3(largo)},setpts=PTS-STARTPTS[s${i}]`);
      if (s.etiqueta) etiquetas.push({ texto: s.etiqueta, desde: inicioSeg[i], hasta: inicioSeg[i] + largo });
    }
  });
  const factor = velocidadMax;
  const velocidad = velocidadMax;
  filtros.push(`${segs.map((_, i) => `[s${i}]`).join("")}concat=n=${segs.length}:v=1:a=0,trim=duration=${f3(dur)},setpts=PTS-STARTPTS,pad=${ANCHO}:${ALTO}:0:0:color=${BANDA}[base]`);

  // Textos: etiquetas de versión y subtítulos (cada texto en su archivo para no escapar nada)
  let ultimo = "base";
  let n = 0;
  const dibujar = (opciones) => {
    const sig = `t${n++}`;
    filtros.push(`[${ultimo}]drawtext=${opciones}[${sig}]`);
    ultimo = sig;
  };
  etiquetas.forEach((e, k) => {
    const archivo = `et_${b.id}_${k}.txt`;
    fs.writeFileSync(path.join(TRABAJO, archivo), e.texto);
    dibujar(`fontfile=segoeuib.ttf:textfile=${archivo}:fontsize=30:fontcolor=white:box=1:boxcolor=0x2f6fed@0.95:boxborderw=14:x=28:y=26:enable='between(t,${f3(e.desde)},${f3(e.hasta)})'`);
  });
  const partes = trozos(b.texto);
  // Cuándo aparece cada subtítulo: si preparar_voz.js dejó el momento exacto de cada palabra,
  // el subtítulo entra justo cuando se dice su primera palabra; si no, se reparte por largo del texto.
  let inicios;
  if (tiempos) {
    let idx = 0;
    inicios = partes.map((p) => {
      const t = PRE + Math.max(tiempos[Math.min(idx, tiempos.length - 1)] - 0.15, 0);
      idx += p.split(/\s+/).length;
      return t;
    });
    inicios[0] = Math.min(inicios[0], PRE);
  } else {
    const totalChars = partes.reduce((a, p) => a + p.length, 0);
    let acum = PRE;
    inicios = partes.map((p) => { const t = acum; acum += (habla * p.length) / totalChars; return t; });
  }
  partes.forEach((p, k) => {
    const ts = inicios[k];
    const d = (k + 1 < partes.length ? inicios[k + 1] : dur - 0.05) - ts;
    // Cada línea se dibuja por separado para que quede centrada
    const lineas = p.split("\n");
    const ALTO_LINEA = 46;
    const y0 = ALTO_VIDEO + (ALTO - ALTO_VIDEO - lineas.length * ALTO_LINEA) / 2;
    lineas.forEach((linea, j) => {
      const archivo = `sub_${b.id}_${k}_${j}.txt`;
      fs.writeFileSync(path.join(TRABAJO, archivo), linea);
      dibujar(`fontfile=segoeui.ttf:textfile=${archivo}:fontsize=36:fontcolor=white:x=(w-text_w)/2:y=${Math.round(y0 + j * ALTO_LINEA + 2)}:enable='between(t,${f3(ts)},${f3(ts + d)})'`);
    });
    srt.push({ desde: inicioGlobal + ts, hasta: inicioGlobal + ts + d, texto: p });
  });

  // Audio: voz (limpia y normalizada) o silencio
  const entradaAudio = segs.length;
  if (voz) {
    args.push("-i", voz);
    // Si la voz ya pasó por preparar_voz.js (limpia y a -16 LUFS) se usa tal cual
    const limpieza = fs.existsSync(path.join(VOZ, ".preparada")) ? "" : "highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11,";
    filtros.push(`[${entradaAudio}:a]aformat=sample_rates=48000:channel_layouts=stereo,${limpieza}adelay=${PRE * 1000}|${PRE * 1000},apad,atrim=duration=${f3(dur)}[aud]`);
  } else {
    args.push("-f", "lavfi", "-t", f3(dur), "-i", "anullsrc=r=48000:cl=stereo");
    filtros.push(`[${entradaAudio}:a]atrim=duration=${f3(dur)}[aud]`);
  }

  const script = path.join(TRABAJO, `filtro_${b.id}.txt`);
  fs.writeFileSync(script, filtros.join(";\n"));
  const salida = path.join(TRABAJO, `bloque_${b.id}.mp4`);
  args.push("-filter_complex_script", script, "-map", `[${ultimo}]`, "-map", "[aud]",
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-r", String(FPS), "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-t", f3(dur), salida);
  run(ffmpeg, args);
  const aviso = factor > 1.6 ? "  ⚠ toma muy acelerada" : "";
  console.log(`Bloque ${b.id} ${b.nombre.padEnd(48)} ${dur.toFixed(1).padStart(5)} s  ${voz ? "voz: " + path.basename(voz) : "sin voz (estimado)"}  tomas x${velocidad.toFixed(2)}${aviso}`);
  return { salida, dur, voz: !!voz };
}

// ------------------------------------------------------------------ principal
fs.rmSync(TRABAJO, { recursive: true, force: true });
fs.mkdirSync(TRABAJO, { recursive: true });
for (const f of ["segoeui.ttf", "segoeuib.ttf"]) fs.copyFileSync(path.join("C:/Windows/Fonts", f), path.join(TRABAJO, f));

const srt = [];
const bloques = [];
let t = 0;
for (const b of guion.bloques) {
  const r = renderBloque(b, t, srt);
  bloques.push(r);
  t += r.dur;
}

if (bloques.some((b) => !b.voz)) SALIDA = path.join(DIR, "salida", "borrador_sin_voz.mp4");
const lista = path.join(TRABAJO, "bloques.txt");
fs.writeFileSync(lista, bloques.map((r) => `file '${r.salida.replace(/\\/g, "/")}'`).join("\n"));
run(ffmpeg, ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lista, "-c", "copy", "-movflags", "+faststart", SALIDA], DIR);
fs.writeFileSync(path.join(DIR, "salida", "subtitulos.srt"),
  srt.map((s, i) => `${i + 1}\n${tiempoSrt(s.desde)} --> ${tiempoSrt(s.hasta)}\n${s.texto}\n`).join("\n"));

const total = duracionDe(SALIDA);
const conVoz = bloques.filter((b) => b.voz).length;
console.log(`\n✔ ${path.relative(DIR, SALIDA)}: ${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, "0")} (${total.toFixed(1)} s) · voz en ${conVoz}/${bloques.length} bloques`);
if (total > 120) console.log("⚠ Pasa de 2:00: hay que leer más rápido o recortar el guion.");
if (conVoz < bloques.length) console.log("ℹ Borrador: faltan audios en voz/ (01.m4a … 07.m4a).");
