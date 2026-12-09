// Genera guion.md (para leer y grabar la voz) a partir de guion.json.
// Uso: node guion.js
const fs = require("fs");
const path = require("path");

const g = JSON.parse(fs.readFileSync(path.join(__dirname, "guion.json"), "utf8"));
const palabras = (t) => t.split(/\s+/).filter(Boolean).length;
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

let t = 0;
let total = 0;
const filas = [];
const bloques = [];
for (const b of g.bloques) {
  const n = palabras(b.texto);
  const dur = n / g.palabras_por_segundo + 0.6; // + respiro entre bloques
  filas.push(`| ${b.id} | ${mmss(t)}–${mmss(t + dur)} | ${b.nombre} | ${n} |`);
  bloques.push(
    `## Bloque ${b.id} · ${b.nombre}  (~${Math.round(dur)} s)\n\n` +
    `*Consigna:* ${b.consigna}  \n*En pantalla:* ${b.pantalla}\n\n` +
    `> ${b.texto}\n\n*Archivo de voz:* \`voz/${b.id}.m4a\`\n`);
  t += dur;
  total += n;
}

const md = `# Guion del video: ${g.titulo}

${g.integrantes} · ${g.curso}

**Duración estimada:** ${mmss(t)} (${total} palabras a ~${g.palabras_por_segundo} palabras/s). Máximo permitido: 2:00.

| Bloque | Tiempo | Parte | Palabras |
|---|---|---|---|
${filas.join("\n")}

## Cómo grabar la voz
1. Usen la **Grabadora de sonido** de Windows o el celular, en un lugar sin eco ni ruido.
2. Graben **cada bloque en un archivo aparte** y nómbrenlo con su número: \`01.m4a\`, \`02.m4a\`, … \`07.m4a\`
   (sirve cualquier formato: m4a, mp3, wav, ogg).
3. Lean tranquilos, sin correr: el video se ajusta a la duración de cada audio.
   Si un bloque sale mal, se repite solo ese.
4. Dejen los archivos en la carpeta \`video/voz/\`.
5. Pueden repartirse los bloques entre los dos (por ejemplo, Anthony los impares y Jorge los pares).

---

${bloques.join("\n")}`;

fs.writeFileSync(path.join(__dirname, "guion.md"), md);
console.log(`guion.md generado: ${total} palabras, ~${mmss(t)}`);
