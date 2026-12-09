# Guion del video: Simulador de Servidor de Descargas

Anthony Martínez · Jorge Medina · Sistemas Operativos · UEES

**Duración estimada:** 1:44 (260 palabras a ~2.6 palabras/s). Máximo permitido: 2:00.

| Bloque | Tiempo | Parte | Palabras |
|---|---|---|---|
| 01 | 0:00–0:16 | Presentación | 39 |
| 02 | 0:16–0:30 | La interfaz y las 4 versiones | 35 |
| 03 | 0:30–0:44 | Básico sin sincronización | 35 |
| 04 | 0:44–1:02 | Básico con mutex | 46 |
| 05 | 1:02–1:16 | Complejo sin y con sincronización | 36 |
| 06 | 1:16–1:34 | Recurso compartido, sección crítica y comparación | 43 |
| 07 | 1:34–1:44 | Cierre | 26 |

## Cómo grabar la voz
1. Usen la **Grabadora de sonido** de Windows o el celular, en un lugar sin eco ni ruido.
2. Graben **cada bloque en un archivo aparte** y nómbrenlo con su número: `01.m4a`, `02.m4a`, … `07.m4a`
   (sirve cualquier formato: m4a, mp3, wav, ogg).
3. Lean tranquilos, sin correr: el video se ajusta a la duración de cada audio.
   Si un bloque sale mal, se repite solo ese.
4. Dejen los archivos en la carpeta `video/voz/`.
5. Pueden repartirse los bloques entre los dos (por ejemplo, Anthony los impares y Jorge los pares).

---

## Bloque 01 · Presentación  (~16 s)

*Consigna:* 2. Nombre del proyecto y situación que resuelve  
*En pantalla:* Tarjeta de título con el nombre del proyecto y los integrantes.

> Somos Anthony Martínez y Jorge Medina, y este es nuestro Simulador de Servidor de Descargas. Un servidor solo puede atender unas pocas descargas a la vez. ¿Qué pasa si muchos clientes, que aquí son hilos, llegan al mismo tiempo?

*Archivo de voz:* `voz/01.m4a`

## Bloque 02 · La interfaz y las 4 versiones  (~14 s)

*Consigna:* 3 a 7. Interfaz y acceso a las cuatro versiones  
*En pantalla:* Página web: se eligen Básico/Complejo y Sin/Con control; cambia el cuadro “¿Qué va a pasar?”.

> En la página web elegimos el tipo de recurso, básico o complejo, y si hay sincronización o no. Combinando esas opciones accedemos a las cuatro versiones. Usamos un límite de tres lugares y seis clientes.

*Archivo de voz:* `voz/02.m4a`

## Bloque 03 · Básico sin sincronización  (~14 s)

*Consigna:* 4 y 8. El problema  
*En pantalla:* Básico SIN control: el contador pasa de 3, aparece ¡SOBRECUPO! y el veredicto ✘ PROBLEMA.

> Primero, el recurso básico sin sincronización: un contador de conexiones. Todos los hilos leen el contador a la vez, ven que hay lugar y entran. El servidor queda en sobrecupo: es una condición de carrera.

*Archivo de voz:* `voz/03.m4a`

## Bloque 04 · Básico con mutex  (~18 s)

*Consigna:* 5 y 8. La solución  
*En pantalla:* Básico CON Lock: cola de espera, “le pasa su lugar a…”, el contador nunca pasa de 3.

> Ahora con un mutex, threading punto Lock: solo un hilo a la vez revisa y cambia el contador. Los que encuentran el servidor lleno esperan en una cola, y cuando uno sale, le pasa su lugar al primero de la fila. Nunca se pasa de tres.

*Archivo de voz:* `voz/04.m4a`

## Bloque 05 · Complejo sin y con sincronización  (~14 s)

*Consigna:* 6 y 7. Recurso complejo  
*En pantalla:* Complejo SIN control: un cliente pisa a otro y faltan MB. Luego Complejo CON Lock: 500 de 500 MB.

> El recurso complejo guarda los slots de descarga y el total de bytes servidos. Sin control, un cliente pisa el slot de otro y se registran menos megas de los reales. Con el Lock, todo cuadra.

*Archivo de voz:* `voz/05.m4a`

## Bloque 06 · Recurso compartido, sección crítica y comparación  (~17 s)

*Consigna:* 8. Recurso compartido, sección crítica y comparación  
*En pantalla:* Tarjeta con el código de conectar() y el bloque with self._lock resaltado; luego la tabla “Comparar los 4 escenarios”.

> El recurso compartido es el contador, o los slots con el total de bytes. La sección crítica es leer, verificar y actualizar ese recurso, por eso va dentro del Lock. La comparación lo confirma: sin control hay errores; con Lock, todo es correcto.

*Archivo de voz:* `voz/06.m4a`

## Bloque 07 · Cierre  (~11 s)

*Consigna:* 9. Principal beneficio  
*En pantalla:* Tarjeta de cierre con los tres beneficios.

> El principal beneficio de la exclusión mutua: el servidor nunca supera su capacidad, no se pierden datos y todos los clientes son atendidos en orden. ¡Gracias!

*Archivo de voz:* `voz/07.m4a`
