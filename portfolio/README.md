# Bardo · Portafolio con calendario

La portada muestra el tablero filtrado por **Piloto móvil**. El recorrido pasa por el detalle de una tarea, la biblioteca de voz, el recorte de audio, la inserción de notas, el editor, el calendario semanal, la búsqueda de horario, la reunión en vivo y los acuerdos. La lámina móvil reúne Inicio, Personal y el resumen de la reunión. El cierre presenta la marca y las tecnologías.

## Ver y usar

- [Caso en español](behance/index.es.html) y [caso en inglés](behance/index.html). Los HTML llevan las imágenes, el ícono y Outfit incrustados. Funcionan sin conexión. La interfaz capturada conserva el español.
- [PNG en español](behance/png-es/) y [PNG en inglés](behance/png/). Cada serie contiene doce láminas en orden de lectura, con un ancho de 2800 px. Para Behance, sube una serie en orden y selecciona la portada aparte.
- [Portada ES](behance/behance-cover-es-1616x1264@2x.png) y [portada EN](behance/behance-cover-1616x1264@2x.png). Hay versiones de 808 × 632 y 1616 × 1264 px, además de los HTML de cada idioma.
- [Vista general](vista-general-slides.png) con las láminas y las portadas a 404 px. La [hoja de contacto](hoja-de-contacto.png) reúne las 34 vistas exploradas. La [selección](seleccion.png) conserva los números de origen para localizar las capturas.
- [Capturas](capturas/). Trece vistas en claro y oscuro. Escritorio a 1440 × 900 @2× y móvil a 390 × 844 @3×. Hay 52 pantallas y dieciséis PNG transparentes de diálogos. Para las piezas largas se amplió la altura disponible, conservando el ancho.
- [Piezas para la web](web/). Trece pares de WebP sin pérdida y un [índice](web/bardo.json) con dimensiones, orden y textos alternativos. El primer par corresponde a la portada. La versión web está en [español](https://www.maxavend.com/proyectos/bardo) e [inglés](https://www.maxavend.com/en/projects/bardo).

## Escenario ficticio

Lumen es una fintech chilena ficticia para trabajadores independientes. El lunes 19 de octubre de 2026 a las 09:40 en Santiago, el equipo de producto revisa cómo retomar el registro tras un error al escanear la cédula. Los proyectos son Piloto móvil y Onboarding v3. Las láminas 7 y 8 muestran la semana del canal y el aviso que recibe Sofía al intentar reservar una hora para probar el piloto móvil a las 10:00. Las sugerencias consideran solo las reuniones del canal. La reunión de producto comienza a las 10:05 y el reloj avanza durante la sesión.

Sofía Herrera (diseño) trabaja con Tomás Fuentes (producto), Camila Rivas (investigación), Diego Morales (frontend), Josefina Lagos (contenidos), Andrés Muñoz (tecnología), Ignacia Vera (datos) y Benjamín Soto (QA). Empresa, personas, documentos, reuniones, tareas y cifras son ficticios. Las seis notas usan voz sintética local. Los audios no se distribuyen.

## Fuente y alcance

Se usó el cliente compilado en `activity/` de `9fff61b`, correspondiente a [RC3](../INFORME-RC3.md). La versión 0.7.0 corresponde al [paquete raíz](../package.json). Las vistas 30 a 33 se capturaron con el cliente de `ebe4b9d`, que incorpora el calendario. Las dos elegidas fueron la 31 y la 33. El ícono y el nombre proceden de `brand/logo/kit`. La fuente editorial Outfit incluye su [licencia](edicion/assets/OFL-Outfit.txt).

Playwright abre el cliente real en Chrome con datos locales en localStorage, IndexedDB y el contexto de canal simulado. Cada combinación de recorrido, tema y dispositivo usa un navegador nuevo. No se conecta una cuenta real de Discord. El móvil está emulado. Esta edición muestra la interfaz web y no certifica el funcionamiento en un teléfono físico, en el cliente de Discord ni en el instalador de escritorio.

## Regenerar desde la raíz del repositorio

Se requieren Node.js, las dependencias ya instaladas de la raíz y de `activity-app` (Sharp y Playwright), Chrome y, para crear los audios de ejemplo, macOS con la voz Paulina y FFmpeg. Los scripts de esta edición están en `portfolio/edicion/`. Antes de sustituir una entrega, guarda su copia en `portfolio/_archivo/AAAA-MM-DD/`.

```sh
TEMPORAL="$(mktemp -d /tmp/bardo-portfolio.XXXXXX)"
git archive 9fff61b activity | tar -xf - -C "$TEMPORAL"
node portfolio/edicion/capturar.mjs "$TEMPORAL"
mkdir "$TEMPORAL/calendario"
git archive ebe4b9d activity | tar -xf - -C "$TEMPORAL/calendario"
node portfolio/edicion/capturar.mjs "$TEMPORAL/calendario" calendario
cp -R "$TEMPORAL/calendario/serie/." "$TEMPORAL/serie/"
node portfolio/edicion/hoja.mjs "$TEMPORAL"
node portfolio/edicion/portada.mjs
node portfolio/edicion/exportar.mjs
node portfolio/edicion/verificar.mjs
```

La extracción temporal deja intactos el build local y las fuentes del producto. Para repetir solo un recorrido, por ejemplo las vistas móviles de la reunión, usa `node portfolio/edicion/capturar.mjs "$TEMPORAL" reunion mobile-dark,mobile-light`. Los otros recorridos son `voz`, `docs` y `tareas`. El servidor escucha en 127.0.0.1 y usa el puerto 4196 salvo que se defina PORT.

Con las capturas seleccionadas ya presentes, basta con los tres últimos comandos para recomponer las piezas. Los textos y los cortes están en `contenido.mjs`. El diseño está en `laminas.css` y `portada.mjs`. Se comprueban tipografía, proporciones, desbordes, alturas, transparencia, dimensiones y bordes. Cada lámina se exporta por separado. El tablero se corta en la fila 1230, la reunión en la 1298 y los tres móviles en la 2247, dentro de franjas vacías.

La edición sin calendario quedó en `_archivo/2026-12-15/antes-del-calendario/`. Los scripts históricos `capture.mjs` y `material.mjs` pertenecen a otra selección y pueden sustituir las capturas actuales si se ejecutan sobre la misma carpeta.
