// Graba automáticamente las tomas del video usando la interfaz web real.
//   node grabar.js            -> graba todas las tomas y las tarjetas
//   node grabar.js basico-sin -> graba solo esa toma
//
// - Levanta web.py, abre la página en Microsoft Edge (sin ventana) a 1280x720 con escala 1.5
//   (= imagen nítida de 1920x960; abajo va la franja de subtítulos) y graba con el "screencast" del navegador.
// - Cada toma queda en salida/tomas/<nombre>.mp4 y sus marcas de tiempo en <nombre>.json.
// - No modifica el proyecto: el cursor y los resaltados solo se inyectan en el navegador de grabación.
const { chromium } = require("playwright-core");
const { spawn, execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const ffmpeg = require("ffmpeg-static");

const RAIZ = path.resolve(__dirname, "..");
const SALIDA = path.join(__dirname, "salida", "tomas");
const PYTHON = process.env.PYTHON || path.join(process.env.USERPROFILE, ".local", "bin", "python3.15.exe");
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
// La imagen final es 1920x960 (+ franja de subtítulos de 120 px = 1920x1080).
// La web se muestra con más zoom (1100 px de ancho) para que el texto se lea en el video.
const VISTA = { width: 1100, height: 550 };
const ESCALA = 1920 / 1100;
const VISTA_TARJETAS = { width: 1280, height: 640 };
const ESCALA_TARJETAS = 1.5;
const CAP = 3, CLIENTES = 6;

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ servidor web.py
function levantarServidor() {
  return new Promise((resolver, rechazar) => {
    const proc = spawn(PYTHON, ["-u", "web.py", "--no-abrir"], { cwd: RAIZ, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    let texto = "";
    const limite = setTimeout(() => rechazar(new Error("web.py no arrancó:\n" + texto)), 15000);
    proc.stdout.on("data", (d) => {
      texto += d;
      const m = texto.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) { clearTimeout(limite); resolver({ proc, url: m[0] }); }
    });
    proc.stderr.on("data", (d) => { texto += d; });
  });
}

async function pedir(url, ruta, datos) {
  const r = await fetch(url + ruta, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(datos) });
  return r.json();
}

/** Ejecuta la simulación real en web.py hasta obtener una corrida que muestre lo que queremos enseñar. */
async function corridaQueMuestre(url, escenario, condicion, intentos = 15) {
  let r;
  for (let i = 1; i <= intentos; i++) {
    r = await pedir(url, "/api/simular", { escenario, capacidad: CAP, clientes: CLIENTES });
    if (condicion(r)) { console.log(`   ${escenario}: corrida elegida en el intento ${i}`); return r; }
  }
  console.log(`   ${escenario}: ninguna corrida cumplió la condición; se usa la última`);
  return r;
}

// ------------------------------------------------------------------ grabación (screencast)
class Grabadora {
  constructor(page) { this.page = page; this.cuadros = []; this.marcas = {}; }
  async iniciar(nombre) {
    this.nombre = nombre;
    this.dir = path.join(SALIDA, nombre + "_cuadros");
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true });
    this.cuadros = []; this.marcas = {};
    this.cdp = await this.page.context().newCDPSession(this.page);
    this.cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
      const archivo = path.join(this.dir, `${String(this.cuadros.length).padStart(5, "0")}.jpg`);
      fs.writeFileSync(archivo, Buffer.from(data, "base64"));
      this.cuadros.push({ archivo, t: metadata.timestamp });
      try { await this.cdp.send("Page.screencastFrameAck", { sessionId }); } catch { /* fin */ }
    });
    await this.cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1920, maxHeight: 960, everyNthFrame: 1 });
    await pausa(300);
    this.t0 = Date.now() / 1000;
  }
  marcar(nombre) {
    this.marcas[nombre] = +(Date.now() / 1000 - this.t0).toFixed(2);
    console.log(`   marca ${nombre} = ${this.marcas[nombre]} s`);
  }
  async terminar() {
    const fin = Date.now() / 1000;
    await this.cdp.send("Page.stopScreencast");
    await pausa(200);
    await this.cdp.detach();
    // Lista de cuadros con su duración real -> video de 30 fps constantes
    const t0 = this.t0;
    const lista = this.cuadros.filter((c, i) => i === this.cuadros.length - 1 || this.cuadros[i + 1].t > t0);
    let txt = "ffconcat version 1.0\n";
    lista.forEach((c, i) => {
      const desde = Math.max(c.t, t0);
      const hasta = i + 1 < lista.length ? lista[i + 1].t : fin;
      txt += `file '${c.archivo.replace(/\\/g, "/")}'\nduration ${Math.max(hasta - desde, 0.001).toFixed(3)}\n`;
    });
    txt += `file '${lista[lista.length - 1].archivo.replace(/\\/g, "/")}'\n`;
    const listaArchivo = path.join(this.dir, "lista.txt");
    fs.writeFileSync(listaArchivo, txt);
    const mp4 = path.join(SALIDA, this.nombre + ".mp4");
    execFileSync(ffmpeg, ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listaArchivo,
      "-vf", "scale=1920:960:flags=lanczos,fps=30,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "16", mp4]);
    const duracion = +(fin - t0).toFixed(2);
    fs.writeFileSync(path.join(SALIDA, this.nombre + ".json"), JSON.stringify({ duracion, marcas: this.marcas }, null, 2));
    fs.rmSync(this.dir, { recursive: true, force: true });
    console.log(`   ✔ ${this.nombre}.mp4 (${duracion} s, ${lista.length} cuadros)`);
  }
}

// ------------------------------------------------------------------ ayudas visuales (solo en la grabación)
const CSS_GRABACION = `
  #cursor-video { position: fixed; z-index: 99999; left: 640px; top: 360px; width: 26px; height: 26px;
    pointer-events: none; transition: left .7s cubic-bezier(.4,0,.2,1), top .7s cubic-bezier(.4,0,.2,1); }
  #cursor-video { transition: left .7s cubic-bezier(.4,0,.2,1), top .7s cubic-bezier(.4,0,.2,1), opacity .4s; }
  /* En la toma de comparación se oculta la columna "Estado final" para que la tabla quepa entera */
  .sin-col-estado #tabla-comparacion th:nth-child(7), .sin-col-estado #tabla-comparacion td:nth-child(7) { display: none; }
  #cursor-video svg { filter: drop-shadow(0 2px 3px rgba(0,0,0,.35)); }
  .clic-video { position: fixed; z-index: 99998; width: 40px; height: 40px; margin: -20px 0 0 -20px; border-radius: 50%;
    border: 3px solid #2f6fed; pointer-events: none; animation: clic-video .5s ease-out forwards; }
  @keyframes clic-video { from { transform: scale(.3); opacity: 1; } to { transform: scale(1.6); opacity: 0; } }
  .resaltado-video { outline: 4px solid #f2a516 !important; outline-offset: 4px; border-radius: 10px;
    box-shadow: 0 0 0 9999px rgba(20, 24, 33, .0); transition: outline-color .3s; }
  html { scroll-behavior: auto !important; }
  body { overflow-x: hidden; }
  ::-webkit-scrollbar { display: none; }
`;

async function prepararPagina(page) {
  await page.addStyleTag({ content: CSS_GRABACION });
  await page.evaluate(() => {
    const c = document.createElement("div");
    c.id = "cursor-video";
    c.innerHTML = `<svg viewBox="0 0 24 24" width="26" height="26"><path d="M3 2l7.5 19 2.6-7.9L21 10.5z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
    document.body.appendChild(c);
    // El scroll "smooth" del navegador deja cuadros a medio dibujar en la grabación.
    // Lo reemplazamos (solo aquí) por un scroll animado cuadro a cuadro.
    const animar = (destino) => {
      const ini = window.scrollY, d = destino - ini, T = 750, t0 = performance.now();
      const paso = (t) => {
        const p = Math.min((t - t0) / T, 1);
        const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        window.scrollTo({ top: ini + d * e, behavior: "instant" });
        if (p < 1) requestAnimationFrame(paso);
      };
      requestAnimationFrame(paso);
    };
    Element.prototype.scrollIntoView = function (opciones) {
      const r = this.getBoundingClientRect();
      const centro = opciones && opciones.block === "center";
      const maximo = document.documentElement.scrollHeight - window.innerHeight;
      const destino = window.scrollY + r.top - (centro ? (window.innerHeight - r.height) / 2 : 8);
      animar(Math.max(0, Math.min(destino, maximo)));
    };
  });
}

async function ocultarCursor(page, si = true) {
  await page.evaluate((si) => { document.querySelector("#cursor-video").style.opacity = si ? "0" : "1"; }, si);
}

async function moverCursor(page, selector) {
  const caja = await page.locator(selector).first().boundingBox();
  const x = caja.x + Math.min(caja.width / 2, 60), y = caja.y + caja.height / 2;
  await page.evaluate(([x, y]) => {
    const c = document.querySelector("#cursor-video");
    c.style.opacity = "1";
    c.style.left = x + "px"; c.style.top = y + "px";
  }, [x, y]);
  await pausa(800);
  return { x, y };
}

async function clic(page, selector) {
  const { x, y } = await moverCursor(page, selector);
  await page.evaluate(([x, y]) => {
    const o = document.createElement("div");
    o.className = "clic-video"; o.style.left = x + "px"; o.style.top = y + "px";
    document.body.appendChild(o); setTimeout(() => o.remove(), 600);
  }, [x, y]);
  await page.locator(selector).first().click();
  await pausa(450);
}

async function resaltar(page, selector, si = true) {
  await page.evaluate(([s, si]) => document.querySelectorAll(s).forEach((e) => e.classList.toggle("resaltado-video", si)), [selector, si]);
}

async function irArriba(page) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await pausa(200);
}

async function elegir(page, tipo, sync, conCursor = true) {
  const t = `input[name="tipo"][value="${tipo}"]`, s = `input[name="sync"][value="${sync}"]`;
  if (conCursor) { await clic(page, `label.opcion:has(${t})`); await clic(page, `label.opcion:has(${s})`); }
  else { await page.check(t); await page.check(s); }
  await page.selectOption("#velocidad", "600"); // "Normal": la misma velocidad que ve cualquier usuario
}

// ------------------------------------------------------------------ tomas
const TOMAS = {
  async interfaz(page, g) {
    await irArriba(page);
    await g.iniciar("interfaz");
    await pausa(800);
    await resaltar(page, "fieldset:nth-of-type(1)");
    g.marcar("recurso");
    await clic(page, 'label.opcion:has(input[value="complejo"])');
    await pausa(500);
    await clic(page, 'label.opcion:has(input[value="basico"])');
    await resaltar(page, "fieldset:nth-of-type(1)", false);
    await resaltar(page, "fieldset:nth-of-type(2)");
    g.marcar("sincronizacion");
    await clic(page, 'label.opcion:has(input[value="con"])');
    await pausa(500);
    await clic(page, 'label.opcion:has(input[value="sin"])');
    await resaltar(page, "fieldset:nth-of-type(2)", false);
    await resaltar(page, ".numeros label:nth-child(-n+2)");
    g.marcar("numeros");
    await moverCursor(page, "#capacidad");
    await pausa(900);
    await moverCursor(page, "#clientes");
    await pausa(1200);
    await resaltar(page, ".numeros label:nth-child(-n+2)", false);
    await moverCursor(page, "#btn-ejecutar");
    await pausa(600);
    await g.terminar();
  },

  async simulacion(page, g, nombre, tipo, sync, corrida) {
    await page.unroute("**/api/simular").catch(() => {});
    await page.route("**/api/simular", (ruta) => ruta.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(corrida) }));
    await irArriba(page);
    await g.iniciar(nombre);
    await pausa(500);
    g.marcar("elegir");
    await elegir(page, tipo, sync, true); // se ve el clic en las opciones de esta versión
    await pausa(400);
    await clic(page, "#btn-ejecutar");
    g.marcar("ejecutar");
    await ocultarCursor(page);
    await page.waitForSelector("#resultado:not([hidden])", { timeout: 60000 });
    g.marcar("resultado");
    await pausa(3200);
    await page.evaluate(() => document.querySelector("#estado-final").scrollIntoView({ behavior: "smooth", block: "center" }));
    g.marcar("estado_final");
    await pausa(3000);
    await g.terminar();
  },

  async comparar(page, g, datos) {
    await page.unroute("**/api/comparar").catch(() => {});
    await page.route("**/api/comparar", (ruta) => ruta.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(datos) }));
    await irArriba(page);
    await page.evaluate(() => {
      document.querySelector("#ejecucion").hidden = true;
      document.querySelector("#resultado").hidden = true;
      document.body.classList.add("sin-col-estado");
    });
    await g.iniciar("comparar");
    await pausa(600);
    await clic(page, "#btn-comparar");
    await ocultarCursor(page);
    await page.waitForSelector("#comparacion:not([hidden])", { timeout: 60000 });
    g.marcar("tabla");
    await pausa(1200);
    await page.evaluate(() => document.querySelector("#tabla-comparacion table").scrollIntoView({ behavior: "smooth", block: "center" }));
    await pausa(5500);
    await g.terminar();
  },
};

async function tarjetas(browser) {
  const ctx = await browser.newContext({ viewport: VISTA_TARJETAS, deviceScaleFactor: ESCALA_TARJETAS });
  const page = await ctx.newPage();
  for (const t of ["titulo", "codigo", "cierre"]) {
    await page.goto("file:///" + path.join(__dirname, "tarjetas", t + ".html").replace(/\\/g, "/"));
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: path.join(SALIDA, `tarjeta_${t}.png`) });
    console.log(`   ✔ tarjeta_${t}.png`);
  }
  await ctx.close();
}

// ------------------------------------------------------------------ principal
(async () => {
  const solo = process.argv[2];
  fs.mkdirSync(SALIDA, { recursive: true });
  const { proc, url } = await levantarServidor();
  console.log("web.py en", url);
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  try {
    if (!solo || solo === "tarjetas") await tarjetas(browser);
    if (solo === "tarjetas") return;

    const ctx = await browser.newContext({ viewport: VISTA, deviceScaleFactor: ESCALA, colorScheme: "light", locale: "es-EC" });
    const page = await ctx.newPage();
    await page.goto(url);
    await page.waitForSelector("#que-pasara h3");
    await prepararPagina(page);
    const g = new Grabadora(page);

    const quiero = (n) => !solo || solo === n;
    if (quiero("interfaz")) await TOMAS.interfaz(page, g);

    const escenas = [
      ["basico-sin", "basico", "sin", (r) => r.pico > CAP],
      ["basico-con", "basico", "con", (r) => r.encolados >= 3 && !r.problemas.length],
      ["complejo-sin", "complejo", "sin", (r) => r.pisados > 0 && r.mb_registrados < r.mb_reales],
      ["complejo-con", "complejo", "con", (r) => r.encolados >= 3 && !r.problemas.length],
    ];
    for (const [nombre, tipo, sync, cond] of escenas) {
      if (!quiero(nombre)) continue;
      console.log("Toma", nombre);
      const corrida = await corridaQueMuestre(url, nombre, cond);
      await TOMAS.simulacion(page, g, nombre, tipo, sync, corrida);
    }

    if (quiero("comparar")) {
      console.log("Toma comparar");
      let datos;
      for (let i = 1; i <= 10; i++) {
        datos = await pedir(url, "/api/comparar", { capacidad: CAP, clientes: CLIENTES });
        const sin = datos.resultados.filter((r) => !r.con_sync);
        if (sin.every((r) => r.problemas.length)) { console.log(`   comparación elegida en el intento ${i}`); break; }
      }
      await TOMAS.comparar(page, g, datos);
    }
  } finally {
    await browser.close();
    proc.kill();
  }
})().catch((e) => { console.error(e); process.exit(1); });
