# Video explicativo (máx. 2:00)

Todo el video se genera con scripts: la app se graba sola en un navegador (Edge) sin tocar la pantalla.

| Archivo | Qué hace |
|---|---|
| `guion.json` | Texto de la narración por bloques (la única fuente del guion) |
| `guion.md` | Guion para leer al grabar la voz (`npm run guion` lo regenera) |
| `tarjetas/` | Tarjetas de título, código (sección crítica) y cierre |
| `grabar.js` | Levanta `web.py` y graba las tomas en `salida/tomas/` |
| `preparar_voz.js` | Limpia UNA grabación con todo el guion, la transcribe en la PC (Whisper) y la corta en `voz/01.wav … 07.wav` |
| `editar.js` | Une tomas + tarjetas + voz + subtítulos → `salida/video_final.mp4` |

## Pasos
1. Instalar dependencias (una sola vez): `npm install`
   - Whisper (para `preparar_voz.js`) va en `herramientas/`: `whisper/Release/whisper-cli.exe`
     (whisper.cpp v1.9.2, `whisper-bin-x64.zip`) y `modelos/ggml-base.bin`. No se sube a git.
2. Grabar las tomas de la app: `npm run grabar`
3. Voz, de una de estas dos formas:
   - **Una sola grabación** con todo el guion: `node preparar_voz.js "ruta/al/audio.ogg"`
   - **Un archivo por bloque** en `voz/` (`01.m4a` … `07.m4a`)
4. Armar el video: `npm run editar`
   - Sin voz sale `salida/borrador_sin_voz.mp4` (tiempos estimados).
   - Con voz sale `salida/video_final.mp4` y `salida/subtitulos.srt`, con cada escena y subtítulo
     entrando justo cuando se dice su frase.
