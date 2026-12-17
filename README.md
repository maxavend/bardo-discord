# Bardo

**Documentos, reuniones y tareas, sin salir de Discord.**

Bardo convierte un canal de Discord en un espacio de trabajo embebido para **crear, importar, leer y compartir documentación**, además de **planificar y conducir reuniones con agenda, tiempos y acuerdos** y **organizar el trabajo del canal en un tablero de tareas**.

Todo ocurre dentro de una **Discord Activity** y se ejecuta sobre una arquitectura serverless con Cloudflare Workers y D1. No requiere un bot conectado permanentemente al Gateway ni un proceso Node ejecutándose 24/7.

Bardo abre en **Inicio**, con el contexto del canal, documentos recientes, borradores pendientes y reuniones para continuar. Desde allí se accede a tres espacios principales:

- **Docs** — documentación compartida, editor enriquecido, biblioteca y exportación.
- **Reuniones** — planificación, agenda en vivo, control de tiempos, acuerdos y recap, con grabaciones de audio en Bardo Web y Desktop.
- **Tareas** — un tablero Kanban por canal, integrado con los miembros, los hilos y los avisos de Discord.

La [guía de aceptación](UAT.md) describe los seis recorridos de prueba, los requisitos de Discord y la recuperación de datos locales anteriores. `/bardo` abre Inicio; los comandos de cada módulo mantienen sus destinos directos.

---

## Docs

Docs permite trabajar con documentación directamente desde Discord, ya sea creando contenido en Bardo o importando archivos existentes.

### Crear documentos

Puedes crear un documento desde Discord con:

```text
/doc-new
```

También puedes hacerlo directamente desde la biblioteca de Bardo con **Crear documento**.

Cada documento dispone de:

- título;
- descripción;
- contenido enriquecido;
- autor;
- información del último cambio;
- estado activo o archivado;
- acceso asociado al servidor y canal de Discord correspondiente.

Los borradores se conservan mientras editas y Bardo mantiene un estado visible de guardado.

### Editor

Bardo incluye un editor de documentos basado en bloques, integrado directamente en la Activity.

Actualmente soporta:

- texto;
- encabezados H1, H2 y H3;
- negrita;
- cursiva;
- subrayado;
- tachado;
- código inline;
- bloques de código;
- enlaces;
- listas con viñetas;
- listas numeradas;
- listas de tareas interactivas;
- citas;
- destacados / callouts;
- tablas;
- separadores;
- bloques desplegables / spoilers.

El editor incluye además:

- toolbar adaptativa según el espacio disponible;
- menú de comandos con `/`;
- navegación del slash menu con teclado;
- undo / redo;
- limpieza de formato;
- copia del contenido;
- reordenamiento de bloques mediante drag handle;
- autosave;
- soporte responsive para la Activity de Discord.

### Importar documentos

Puedes subir archivos desde la propia biblioteca o mediante:

```text
/doc-upload
```

`/upload-docs` sigue disponible como alias de compatibilidad.

Formatos soportados:

| Formato | Soporte | Comportamiento |
| --- | --- | --- |
| `.md` / `.markdown` | ✅ | Se conserva como Markdown canónico |
| `.txt` | ✅ | Se normaliza al sistema de lectura de Bardo |
| `.docx` | ✅ | Se extrae y normaliza su estructura semántica |
| `.pdf` | ✅ | Se extrae el texto y se normaliza |
| `.doc` | ❌ | Debe convertirse previamente a `.docx` |

Bardo intenta conservar elementos como títulos, listas, tablas, énfasis y enlaces al importar documentos.

Los PDF escaneados que no contienen texto seleccionable todavía requieren OCR y no pueden reconstruirse automáticamente.

### Preview dentro del canal

Cuando un documento se comparte en Discord, Bardo publica una tarjeta utilizando **Discord Components V2**.

La tarjeta contiene:

- título;
- una vista previa corta del contenido;
- acceso directo mediante **Abrir documento**.

Al abrirlo, Discord inicia la Activity de Bardo y muestra el documento completo con scroll continuo.

No existe paginación manual para la lectura.

### Biblioteca

Cada canal dispone de su propio contexto de documentos.

Desde la biblioteca puedes:

- buscar documentos;
- abrir documentos;
- continuar la última lectura;
- crear documentos;
- subir archivos;
- editar;
- duplicar;
- copiar el contenido;
- compartir nuevamente un documento en el canal;
- archivar;
- restaurar documentos archivados;
- eliminar definitivamente.

Bardo recuerda además el último documento abierto y la posición aproximada de lectura para facilitar la continuación.

### Exportar

Un documento puede exportarse o copiarse como:

- Markdown (`.md`);
- HTML (`.html`);
- PDF (`.pdf`);
- Word (`.docx`);
- impresión / PDF del navegador.

También puedes abrir una vista previa de Markdown antes de descargarlo.

---

## Reuniones

Bardo incluye un segundo espacio dedicado a organizar y conducir reuniones directamente desde Discord.

Puedes crear una nueva reunión con:

```text
/reu-new
```

Y consultar las reuniones del canal con:

```text
/reus
```

### Calendario del canal

En **Reuniones → Calendario** puedes cambiar entre mes, semana y día. Selecciona una fecha y pulsa **Programar reunión**, o elige una franja en la vista semanal o diaria. En escritorio puedes arrastrar una reunión o ajustar su término desde el borde inferior. Revisa el horario y confirma los cambios en el formulario. También puedes editarlo con teclado o en móvil.

- **Buscar horario libre en el canal** sugiere horas entre las 09:00 y las 18:00 según las reuniones del canal. No consulta calendarios personales. Si coinciden reuniones, puedes guardar de todos modos.
- El calendario usa la zona del espacio y permite elegir la del dispositivo si difiere. Las reuniones antiguas sin zona confirmada siguen en **Lista**. Abre su agenda y confirma la zona para ubicarlas en el calendario.
- Desde una reunión puedes abrir su agenda o descargar una copia `.ics` con el título y el horario. La copia no se actualiza automáticamente.

### Planificación

Cada reunión puede contener:

- título;
- descripción u objetivo;
- fecha;
- hora de inicio;
- duración estimada;
- organizador;
- participantes;
- bloques de agenda;
- puntos dentro de cada bloque;
- responsables;
- breaks;
- acuerdos y decisiones.

Los bloques y puntos pueden añadirse, editarse, eliminarse y reordenarse.

Bardo recalcula los tiempos estimados de la reunión cuando cambia la agenda.

### Reunión en vivo

Una agenda puede convertirse en una sesión activa.

Durante la reunión, Bardo permite:

- iniciar la sesión;
- pausar;
- reanudar;
- avanzar al siguiente punto;
- avanzar al siguiente bloque;
- saltar puntos;
- saltar bloques;
- marcar temas como completados;
- extender un bloque;
- dejar un bloque sin límite de tiempo;
- registrar acuerdos;
- asociar responsables a los acuerdos;
- interrumpir una reunión conservando su estado;
- reanudar una reunión interrumpida;
- finalizar la sesión.

Bardo mantiene el contexto del bloque y del punto que están activos y utiliza esa información para relacionar acuerdos con el momento correcto de la agenda.

Cuando un bloque se acerca a su límite, Bardo puede advertir que quedan cinco minutos.

### Notas de voz y grabaciones

En **Notas de voz** puedes grabar, importar audio del equipo, buscar por nombre y escuchar a distintas velocidades. Con **Crear extracto** marcas el inicio y el fin sobre la forma de onda, escuchas la selección y la guardas como una nota independiente. El original queda disponible.

Dentro de un documento, **Grabar aquí** permite seguir escribiendo y guardar la grabación en el texto. **Insertar nota** abre la biblioteca. También puedes usar **Copiar para documento** y pegar una nota o un extracto en el editor. El documento conserva su nombre y referencia. El audio se reproduce en la cuenta y el dispositivo que lo guardaron.

En **Ajustes de sonido** puedes elegir el micrófono, ajustar el procesamiento de voz y la calidad de grabación. Para comprobar ambos lados de una llamada, selecciona **Micrófono y audio de llamada** cuando la segunda fuente esté disponible y escucha la muestra.

En la web puedes usar el micrófono y, en Chrome o Edge de escritorio, el audio de una pestaña. Desktop ofrece el audio del equipo en Windows y desde macOS 14.2. Si eliges **Ambos**, Bardo mezcla el micrófono con la segunda fuente y guarda un archivo de audio.

En las reuniones, pulsa **Grabar**. En el resumen puedes reproducir y descargar la grabación o elegir **Guardar en Notas de voz** para recortarla. Bardo guarda los audios en IndexedDB del dispositivo.

También se recuperan fragmentos de grabaciones interrumpidas anteriores y se conservan los audios de temas o bloques eliminados. Para recuperar otro contenido antiguo, consulta `/ayuda` → **Recuperar contenido anterior** antes de borrar datos del navegador o de Discord.

### Acuerdos y decisiones

Durante la sesión se pueden registrar decisiones sin abandonar la agenda.

Cada acuerdo puede almacenar:

- contenido;
- bloque relacionado;
- punto relacionado;
- responsable opcional;
- momento de captura.

Los acuerdos permanecen asociados al contexto de la reunión y aparecen posteriormente en el recap.

### Recap

Al finalizar o interrumpir una sesión, Bardo construye un resumen estructurado con:

- tiempo efectivo;
- tiempo planificado;
- bloques completados;
- bloques saltados;
- temas tratados;
- temas saltados;
- cantidad y duración de grabaciones;
- decisiones y acuerdos registrados.

Desde el recap puedes:

- copiar un resumen listo para compartir;
- reproducir las grabaciones organizadas por bloque y punto;
- revisar acuerdos y responsables;
- reanudar una reunión interrumpida;
- crear una nueva reunión;
- guardar el acta como un documento dentro de **Docs**.

De esta forma, Docs y Reuniones no funcionan como herramientas aisladas: el resultado de una reunión puede convertirse directamente en documentación del canal.

### Historial

Bardo diferencia reuniones:

- programadas;
- en curso;
- pausadas;
- interrumpidas;
- finalizadas;
- archivadas.

Las reuniones archivadas pueden restaurarse o eliminarse definitivamente.

---

## Tareas

Cada canal tiene un tablero Kanban compartido. Se abre desde Inicio, desde el header de Documentos o Reuniones, o con:

```text
/tarea titulo:"Enviar la minuta" responsable:@Ana fecha:mañana
/tareas
```

- **Columnas:** parten como *Por hacer*, *En curso* y *Hecho*; se pueden renombrar, agregar (hasta 6), reordenar y eliminar (sus tareas se mueven a la columna que elijas). Siempre hay una columna «Hecho»: lo que llega ahí cuenta como terminado.
- **Tarjetas:** título, descripción, responsable (un miembro del servidor que pueda ver el canal), prioridad, etiquetas (hasta 8 por tablero), subtareas, fecha límite y documentos de Bardo enlazados.
- **Discord:** al asignar una tarea el bot avisa en el canal mencionando a la persona y le envía un mensaje directo sin la descripción. Cada persona recibe a lo más un aviso por tarjeta. Si Discord rechaza el aviso (permisos, MD cerrados), la tarjeta lo muestra y permite reintentar. Cada tarjeta puede abrir un hilo en el canal para conversarla.
- **Reuniones → tareas:** desde el resumen de una reunión, «Crear tareas» convierte los acuerdos en tarjetas; repetirlo no crea duplicados.
- **Colaboración:** los cambios propios se ven al instante y los de otras personas llegan en unos segundos. Mover y editar a la vez nunca choca; si dos personas cambian el mismo campo, se conserva la versión guardada primero y se avisa a la otra. Sin conexión, los cambios quedan en el dispositivo y se envían al volver.
- **Teclado y móvil:** el asa de cada tarjeta se toma con Espacio y se mueve con las flechas; en el teléfono se ve una columna por pestaña y se mueve con «Mover a».

Para los avisos y los hilos, el bot necesita en el canal: **Ver canal**, **Enviar mensajes**, **Crear hilos públicos** y **Enviar mensajes en hilos**. Los hilos solo se abren en canales de texto o de anuncios (no en canales de voz).

---

## Ajustes

El engranaje del header abre **Ajustes**, en tres niveles. Cada uno dice a quién afecta:

- **Personal** (cada persona): tema claro, oscuro o del sistema; con qué abre Bardo (Inicio o lo último que usaste), y si quieres recibir un mensaje directo cuando te asignan una tarea.
- **Espacio** (todo el canal; lo cambia quien gestiona el canal en Discord): nombre del espacio que se ve en el header, zona horaria del canal y avisos de Tareas (mención en el canal y mensaje directo). También muestra qué puede hacer el bot en ese canal según sus permisos.
- **Servidor** (todos los canales; lo cambia quien administra el servidor): zona horaria y avisos por defecto. Un canal puede elegir otra cosa; si no, hereda lo del servidor.

La zona horaria define «hoy», las tareas vencidas y las fechas de `/tarea` y `/reu-new`. Discord no la entrega, así que la primera persona que abre Bardo en un servidor la define con la de su dispositivo; después se puede cambiar en Ajustes.

---

## Bardo en el navegador y con IA

Además de la Activity, Bardo puede usarse como una web aparte y desde herramientas de IA. Ambas opciones se activan con `WEB_ORIGIN` y usan el mismo Worker y los mismos datos que la Activity. Los pasos están en [DEPLOYMENT.md](DEPLOYMENT.md).

### Web

- Entra con Discord para abrir tu espacio **Personal** o los espacios privados a los que te han invitado. Solo se solicita el permiso `identify`.
- Para trabajar con otras personas, elige **Nuevo espacio** y crea una invitación de lectura o edición en **Personas y permisos**. Cada enlace sirve una vez y vence en siete días. El propietario puede revocarlo, ajustar permisos por nota, quitar miembros y transferir la propiedad.
- **Abrir espacio** lleva al editor completo, reuniones, calendario, tareas y notas de voz. Las grabaciones locales siguen siendo personales. Para compartir una sola nota desde Personal, elige **Compartir** y habilita la lectura o la edición por enlace. Para dejar de compartirla elige **Solo tú**.
- Con Discord la raíz abre **Mis servidores**. Elige un servidor y después un canal; los canales recientes son accesos explícitos y los enlaces directos siguen abriendo su canal.
- Aparecen los servidores donde están la persona y el bot, con los canales que esa persona puede ver. La búsqueda y los avisos distinguen servidores sin canales, permisos y fallos temporales; si falla una parte de Discord, los otros servidores siguen disponibles.
- Dentro de cada servidor, los canales con contenido aparecen primero, ordenados por última actualización y con cantidades de documentos, reuniones y tareas sin archivar. Los canales vacíos siguen accesibles y la búsqueda abarca ambos grupos. El resumen respeta los permisos de Discord y excluye documentos personales; si falla, puedes seguir entrando a los canales y reintentarlo.
- Para volver a **Mis servidores**, usa el enlace directo del encabezado en móvil, el nombre del espacio o el menú de usuario. La búsqueda y el regreso permanecen visibles al recorrer los canales. Desde el inicio también puedes agregar Bardo a Discord, cambiar el tema y gestionar tus conexiones de IA.
- Diferencias con la Activity: no se ve quién está conectado a la Activity, y compartir copia una dirección en lugar de abrir el diálogo de Discord.

### Bardo Desktop (macOS y Windows)

[`apps/desktop`](apps/desktop) es **Bardo Desktop**, Bardo como app instalable (Electron). Muestra la misma web. El navegador del sistema confirma la cuenta elegida y la app recibe una sesión de Bardo. Recuerda el último canal, trae menú nativo, atajos (`⌘P` para ir a un canal, `⌘N` para un documento nuevo, `⌘1`–`⌘4` para cada sección), una bienvenida de primer uso, enlaces `bardo://` y actualizaciones automáticas. El servidor la trata como cliente OAuth de primera parte (`bardo_desktop`, permiso `bardo:app`, rutas `/api/app/*`). Instalación, firma y publicación: [apps/desktop/README.md](apps/desktop/README.md).

### Servidor MCP

Claude Code, Codex y otros clientes compatibles se conectan a `/mcp` y autorizan con OAuth en el navegador. Cada herramienta actúa con el nombre de quien la autorizó y pasa por los mismos permisos que la interfaz.

En el menú de tu cuenta en la web, abre **Conexiones de IA**, elige tu cliente y pulsa **Copiar prompt para mi agente**. Pégalo en el cliente y completa la autorización de Bardo en el navegador. El agente comprueba el resultado con `connection_status`, que devuelve los permisos concedidos sin leer contenido del canal. La configuración manual ofrece la dirección de esta instalación y los comandos del cliente. [Guía MCP de Codex](https://developers.openai.com/codex/mcp/) · [Guía MCP de Claude Code](https://code.claude.com/docs/en/mcp)

| Permiso | Permite | Al autorizar |
| --- | --- | --- |
| `bardo:read` | Ver canales, documentos, reuniones, tareas y personas | Siempre incluido |
| `bardo:write` | Crear, editar y archivar. Asignar una tarea puede avisar a esa persona | Marcado |
| `bardo:share` | Publicar en canales, enviar mensajes directos, abrir enlaces, crear hilos y eliminar para siempre | Sin marcar |

Las escrituras quedan registradas durante 90 días en `mcp_audit`, con la persona, el cliente, la herramienta y el destino. El plugin de [`plugins/bardo`](plugins/bardo) trae el servidor y las instrucciones de uso:

```bash
claude plugin marketplace add maxavend/bardo-discord
claude plugin install bardo@bardo
```

```bash
codex plugin marketplace add maxavend/bardo-discord
```

En Codex, después instálalo desde el directorio de plugins.

---

## Comandos de Discord

Bardo registra actualmente los siguientes comandos:

| Comando | Función |
| --- | --- |
| `/bardo` | Abre siempre Inicio de Bardo en el canal, sin opciones de sección |
| `/doc-new` | Crea un nuevo documento; el `titulo` opcional queda precargado en el editor |
| `/doc-upload` | Importa un Markdown, TXT, PDF o Word y lo comparte con el canal |
| `/docs` | Lista los documentos del canal con botones para abrir los cinco más recientes |
| `/reu-new` | Agenda una reunión (`fecha` AAAA-MM-DD y `hora` HH:MM se validan; sin fecha, hoy en America/Santiago) |
| `/reus` | Muestra las reuniones programadas, en curso y pasadas del canal |
| `/tarea` | Crea una tarea en el tablero del canal (`responsable` y `fecha` opcionales: AAAA-MM-DD, «hoy» o «mañana»); avisa a quien la recibe |
| `/tareas` | Muestra solo a ti las tareas abiertas del canal; `mias:true` filtra las tuyas |
| `/ayuda` | Muestra los comandos y las indicaciones de recuperación de contenido anterior (mensaje privado) |
| `/upload-docs` | Alias legado de `/doc-upload` |

Los botones y `/bardo` guardan su destino durante 10 minutos, así la Activity abre la sección correcta aunque Discord móvil no envíe el `custom_id`. La zona horaria de `/reu-new` se puede cambiar con la variable `BARDO_TIME_ZONE`.

Para registrar los comandos:

```bash
npm run register
```

El script utiliza `PUT` sobre los comandos del guild, por lo que reemplaza la colección actual de comandos de esa aplicación por los comandos definidos por Bardo.

---

## Arquitectura

Bardo utiliza una arquitectura serverless.

```mermaid
flowchart LR
    Discord[Discord] --> Interactions[HTTP Interactions]
    Interactions --> Worker[Cloudflare Worker]

    Worker --> Components[Components V2]
    Components --> Activity[Discord Activity]

    Worker <--> D1[(Cloudflare D1)]
    Activity <--> APIs[Docs API / Planner API]
    APIs <--> D1

    Activity --> IDB[(IndexedDB)]
    IDB --> Audio[Grabaciones locales]
```

### Discord HTTP Interactions

Los slash commands y botones llegan al Worker mediante HTTP Interactions.

No es necesario mantener una conexión permanente con Discord Gateway.

### Components V2

Bardo utiliza Components V2 para publicar previews de documentos, reuniones y accesos a la Activity directamente en el canal.

### Discord Activity

La interfaz principal se ejecuta como una aplicación React embebida en Discord.

La Activity contiene:

- biblioteca de Docs;
- lector;
- editor;
- importadores;
- exportadores;
- Planner de reuniones;
- sesión en vivo;
- reproductor de grabaciones;
- recap.

### Cloudflare Workers

Cloudflare Workers sirve como backend serverless de Bardo y también entrega los assets estáticos de la Activity.

Las rutas `/api/*` son procesadas por el Worker antes de los assets estáticos.

### Cloudflare D1

D1 almacena, entre otros datos:

- documentos normalizados;
- metadatos;
- contexto de acceso por guild;
- acceso por canal;
- sesiones de la Activity;
- intents de apertura;
- información de reuniones;
- estado compartido de sesiones.

Para PDF y DOCX importados desde Discord, Bardo puede almacenar temporalmente el archivo fuente mientras se normaliza.

Cuando la normalización termina, el documento canónico queda almacenado y el binario fuente se elimina.

### IndexedDB

Las grabaciones utilizan almacenamiento local mediante IndexedDB.

Esto evita introducir archivos de audio pesados directamente en D1 y permite recuperar grabaciones persistidas desde el navegador que las creó.

---

## Seguridad y acceso

Bardo no trata los documentos como recursos públicos.

El acceso se determina a partir del contexto autenticado de Discord y contempla:

- usuario;
- servidor / guild;
- canal;
- permisos para visualizar ese canal.

Los documentos mantienen ACL por guild y canal, y la API comprueba que la sesión actual tenga acceso antes de entregar contenido o archivos fuente.

Además:

- `.env` y credenciales permanecen fuera del repositorio;
- los secretos de producción viven en Cloudflare Secrets;
- las respuestas privadas de la API utilizan `Cache-Control: private, no-store`;
- los archivos binarios temporales de importación no permanecen almacenados después de normalizarse;
- los documentos utilizan identificadores opacos;
- Bardo evita generar menciones accidentales al publicar sus Components en Discord.
- en la web y el MCP, los tokens se guardan solo como hash, el token de Discord no se conserva y la autorización exige PKCE; el contenido que entrega el MCP se marca como información, no como instrucciones.

---

## Límites actuales

El contenido normalizado de un documento tiene actualmente un límite de:

```text
1.800.000 bytes
```

aproximadamente **1,8 MB**.

Este límite mantiene cada documento dentro del modelo de almacenamiento utilizado actualmente por Bardo.

También existen estas limitaciones:

- Word `.doc` legado no está soportado;
- PDF escaneado sin texto seleccionable todavía requiere OCR;
- el audio de las reuniones se almacena localmente en IndexedDB;
- algunas capacidades de exportación dependen del entorno de producción de la Activity.

---

## Stack

La implementación actual utiliza principalmente:

- React 19;
- Vite 8;
- Discord Embedded App SDK;
- Discord.js;
- Cloudflare Workers;
- Cloudflare D1;
- Plate;
- Tailwind CSS 4;
- shadcn;
- Base UI / Radix UI;
- Motion;
- Gravity UI Icons;
- Mammoth;
- unPDF;
- Turndown;
- pdf-lib.

---

## Requisitos

- Node.js **22.12 o superior**.
- Aplicación Bardo creada en Discord Developer Portal.
- Cuenta de Cloudflare.
- Wrangler autenticado.
- Base de datos D1 configurada.

---

## Instalación local

Instala las dependencias del backend y de la Activity:

```bash
npm ci
npm ci --prefix activity-app
```

Crea el archivo de variables locales:

```bash
cp .env.example .env
```

`.env` se utiliza para tareas locales como registrar los comandos del guild:

```env
DISCORD_TOKEN=pega_aqui_el_token_del_bot
DISCORD_GUILD_ID=pega_aqui_el_id_de_tu_servidor
```

---

## Registrar los comandos

```bash
npm run register
```

Esto registra:

```text
/bardo
/doc-new
/doc-upload
/docs
/reu-new
/reus
/tarea
/tareas
/ayuda
/upload-docs
```

---

## Cloudflare

Autentica Wrangler:

```bash
npx wrangler login
```

Aplica las migraciones:

```bash
npx wrangler d1 migrations apply bardo-db --remote
```

Configura los secretos de producción:

```bash
npx wrangler secret put DISCORD_PUBLIC_KEY
npx wrangler secret put DISCORD_TOKEN
npx wrangler secret put DISCORD_CLIENT_SECRET
```

Despliega:

```bash
npm run deploy
```

Worker actual:

```text
https://bardo-discord.bardo-discord.workers.dev
```

---

## Discord · Interactions Endpoint

En:

**Discord Developer Portal → Bardo → Información general**

configura:

```text
https://bardo-discord.bardo-discord.workers.dev
```

---

## Discord · Activity

En:

**Activities / Actividades → Settings / Configuración**

configura:

```text
Prefix: /
Target: bardo-discord.bardo-discord.workers.dev
```

---

## Desarrollo

Inicia Bardo localmente:

```bash
npm run dev
```

El comando construye primero la Activity y luego inicia Wrangler.

### Web y MCP en local

Crea `.dev.vars` con `WEB_ORIGIN=http://localhost:8787` y `DISCORD_CLIENT_SECRET`, y agrega `http://localhost:8787/auth/discord/callback` como redirect en el portal de Discord. Sin `WEB_ORIGIN`, fuera de Discord se abre el modo local de siempre.

### Validaciones

```bash
npm run check
```

Ejecuta lint, build y comprobaciones de sintaxis del backend.

### Tests

```bash
npm test
```

La aplicación de la Activity también dispone de sus propias validaciones:

```bash
npm --prefix activity-app run check
npm --prefix activity-app run test:e2e
```

---

## Filosofía

Bardo busca que la documentación y las reuniones formen parte de la conversación del equipo en lugar de vivir como herramientas completamente separadas.

Un archivo compartido en un canal puede convertirse en un documento editable. Una reunión puede construirse desde una agenda, ejecutarse en vivo y terminar como un acta dentro de Docs.

**Discord sigue siendo el punto de encuentro. Bardo añade la capa de trabajo alrededor de él.**
