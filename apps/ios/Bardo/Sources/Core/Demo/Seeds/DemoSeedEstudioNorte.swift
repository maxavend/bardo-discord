#if DEBUG || BARDO_DEMO
import Foundation

// MARK: Estudio Norte · #general

extension DemoStore {
    func seedGeneral() -> ChannelData {
        let welcome = doc(
            "d-bienvenida", "Bienvenida a Estudio Norte",
            about: "Cómo trabajamos, horarios y primeros pasos para quien llega al equipo.",
            by: "Camila Rojas", editedBy: "Matías Fuentes",
            createdDaysAgo: 60, updatedHoursAgo: 5 * 24,
            markdown: #"""
            # Bienvenida a Estudio Norte

            Este canal es el punto de encuentro de **todo el equipo**. Aquí compartimos avisos generales, dudas rápidas y enlaces útiles. Para temas de un proyecto, usa su canal: _#producto_, _#diseño_ o _#daily_.

            ## Cómo trabajamos

            - Las decisiones importantes quedan escritas en un documento de **Bardo**, no solo en el chat.
            - Las reuniones tienen agenda con bloques y tiempos; si no hay agenda, no hay reunión.
            - Las tareas viven en el tablero de cada canal, con responsable y fecha.

            ## Horarios

            Trabajamos en horario de Santiago (`America/Santiago`). El núcleo de coordinación es de **10:00 a 16:00**; fuera de ese rango nadie espera una respuesta inmediata. Los viernes cerramos a las 15:00.

            ## Primeros pasos

            1. Completa tu perfil en Discord con tu nombre y tu rol.
            2. Lee la [guía de onboarding](https://bardo.cl/ayuda/onboarding) del equipo.
            3. Preséntate en este canal con una foto de tu espacio de trabajo.
            4. Pide a _Matías_ los accesos al Drive y a las herramientas de diseño.

            ## Pendientes de la semana

            - [x] Actualizar el calendario de feriados de diciembre
            - [ ] Confirmar asistencia al asado de fin de año
            - [ ] Subir las boletas de la caja chica de noviembre

            > Si algo no está claro, pregunta. Preferimos diez preguntas a un supuesto equivocado.
            """#
        )
        return ChannelData(documents: [welcome], board: Self.board())
    }
}

// MARK: Estudio Norte · #producto

extension DemoStore {
    func seedProducto() -> ChannelData {
        let retroStart = at(-2, 16)
        let retroDay = BardoDates.longDate(retroStart, timeZone: timeZone)

        let documents: [BardoDocument] = [
            doc(
                "d-roadmap", "Roadmap del primer semestre 2027",
                about: "Objetivos, foco por trimestre y riesgos del semestre.",
                by: "Camila Rojas",
                createdDaysAgo: 21, updatedHoursAgo: 0.5,
                markdown: #"""
                # Roadmap del primer semestre 2027

                Este documento resume **qué queremos lograr** entre enero y junio, y quién lidera cada frente. Lo revisamos cada dos semanas en la _Revisión semanal de producto_.

                ## Objetivos

                1. Duplicar la activación de cuentas nuevas del plan Pyme.
                2. Cerrar el piloto con **Andes Retail** y convertirlo en contrato anual.
                3. Lanzar la app móvil en iPhone con documentos, reuniones y tareas.

                ## Plan por trimestre

                | Trimestre | Foco | Responsable |
                | --- | --- | --- |
                | Q1 | Onboarding 2.0 y métricas de activación | Camila Rojas |
                | Q1 | Piloto Andes Retail | Tomás Herrera |
                | Q2 | App móvil (beta privada) | Diego Muñoz |
                | Q2 | Campaña de lanzamiento | Valentina Soto |

                ## Lo que no haremos

                - Integración con planillas externas: la retomamos en el segundo semestre.
                - Temas visuales personalizados por cliente.

                ## Riesgos

                > El equipo de ingeniería tiene **una persona menos** hasta marzo. Si el piloto pide cambios grandes, priorizamos el piloto y movemos la beta móvil.

                ### Próximos pasos

                - [x] Validar objetivos con dirección
                - [x] Compartir el borrador en #producto
                - [ ] Estimar el esfuerzo de la app móvil con `Diego`
                - [ ] Publicar la versión final antes de la planificación de enero

                Más contexto en la [presentación de estrategia](https://bardo.cl/estrategia-2027).
                """#
            ),
            doc(
                "d-onboarding", "Guía de onboarding para personas nuevas del equipo de producto",
                about: "Primeras dos semanas: accesos, entorno local y a quién preguntar.",
                by: "Matías Fuentes", editedBy: "Camila Rojas",
                createdDaysAgo: 45, updatedHoursAgo: 26,
                markdown: #"""
                # Guía de onboarding para personas nuevas del equipo de producto

                ¡Te damos la bienvenida! Esta guía te acompaña durante tus **primeras dos semanas**. No tienes que leerla de una vez: vuelve a ella cuando la necesites.

                ## Antes del primer día

                - [ ] Pedir acceso al Drive del equipo (lo gestiona _Matías_)
                - [ ] Aceptar la invitación al servidor de Discord **Estudio Norte**
                - [ ] Instalar Bardo en tu computador y en tu teléfono

                > Recuerda pedir acceso al Drive **antes del lunes**: la aprobación puede tardar un día hábil.

                ## Tu primera semana

                1. Lee el [roadmap del semestre](https://bardo.cl/docs/roadmap) y anota tus dudas.
                2. Asiste a la _Revisión semanal de producto_ como oyente.
                3. Toma una tarea con la etiqueta «Documentación» en el tablero de #producto.

                ## Levantar el entorno local

                Para revisar los prototipos necesitas el proyecto web corriendo en tu equipo:

                ```bash
                git clone https://github.com/estudio-norte/app-web.git
                cd app-web
                npm install
                npm run dev
                ```

                Si `npm run dev` falla por la versión de Node, usa la que indica el archivo `.nvmrc`.

                ## A quién preguntar

                - **Producto y prioridades:** Camila Rojas
                - **Diseño y prototipos:** Tomás Herrera
                - **Datos y métricas:** Javiera Pérez
                - **Accesos y herramientas:** Matías Fuentes

                ### Preguntas frecuentes

                **¿Puedo cambiar una tarea de columna?** Sí, siempre que dejes un comentario si la mueves hacia atrás.

                **¿Dónde quedan las actas?** En Documentos de cada canal, con el origen «Acta de reunión».
                """#
            ),
            doc(
                "d-acta-retro", "Acta: Retro del sprint 14",
                about: "Acuerdos y temas tratados en la retro del sprint 14.",
                by: "Camila Rojas",
                createdDaysAgo: 2, updatedHoursAgo: 47,
                source: "Acta de reunión",
                markdown: #"""
                # Acta: Retro del sprint 14

                > **Fecha:** \#(retroDay) | **Facilita:** Camila Rojas | **Duración:** 56 min (de 60 min planificados) | **Acuerdos:** 3

                ---

                ## Resumen de acuerdos

                - **Diego corrige el error al exportar a PDF antes del jueves.**
                  _Surgió en: Qué no funcionó → Exportación a PDF | Responsable: @Diego_
                - **Las historias sin criterio de aceptación no entran al sprint.**
                  _Surgió en: Qué no funcionó → Historias a medio definir | Responsable: @Camila_
                - **Probamos la daily de 10 minutos durante dos semanas.**
                  _Surgió en: Qué probamos ahora → Formato de la daily | Responsable: @Tomás_

                ## Agenda por bloques

                ### 1. Check-in (5 min)

                * **Facilita:** Camila Rojas

                ### 2. Qué funcionó (15 min)

                **Temas:**

                - [x] Entrega del nuevo editor · _Valentina_ _(Tratado)_
                - [x] Pruebas con usuarios del plan Pyme · _Javiera_ _(Tratado)_

                ### 3. Qué no funcionó (20 min)

                **Acuerdos de este bloque:** 2

                **Temas:**

                - [x] Exportación a PDF · _Diego_ _(Tratado)_
                - [x] Historias a medio definir · _Camila_ _(Tratado)_

                ### 4. Qué probamos ahora (15 min)

                **Temas:**

                - [x] Formato de la daily · _Tomás_ _(Tratado)_
                - [ ] Rotación de quien facilita · _Matías_ _(Saltado)_

                ### 5. Cierre (5 min)

                Cada persona dijo en una palabra cómo se va. Las más repetidas: «ordenado», «cansado» y «con ganas».
                """#
            ),
            doc(
                "d-andes", "Propuesta para Andes Retail",
                about: "Alcance, etapas y precio del piloto para Andes Retail.",
                by: "Tomás Herrera", editedBy: "Camila Rojas",
                createdDaysAgo: 8, updatedHoursAgo: 3,
                markdown: #"""
                # Propuesta para Andes Retail

                **Cliente:** Andes Retail S.A. · **Contacto:** Paula Riquelme, gerenta de operaciones · **Estado:** en revisión interna

                ## Contexto

                Andes Retail tiene **42 tiendas** entre Arica y Puerto Montt. Hoy coordinan las aperturas de temporada por correo y planillas, y pierden acuerdos entre una reunión y otra. Quieren centralizar actas, tareas y responsables en Discord, donde ya conversan sus jefaturas de tienda.

                ## Qué proponemos

                1. Un servidor por zona (norte, centro y sur) con canales por tienda.
                2. Plantillas de reunión para la _apertura semanal_ y el _cierre de mes_.
                3. Tableros con columnas por etapa de apertura y fechas comprometidas.

                ## Alcance del piloto

                | Etapa | Duración | Tiendas |
                | --- | --- | --- |
                | Configuración y capacitación | 2 semanas | 3 |
                | Piloto acompañado | 6 semanas | 12 |
                | Evaluación | 1 semana | 12 |

                ## Precio

                El piloto cuesta **UF 38** en total. Si firman el contrato anual antes de marzo, ese monto se descuenta de la primera factura.

                ## Pendientes antes de enviar

                - [x] Validar el alcance con Tomás
                - [ ] Revisar el precio con finanzas
                - [ ] Adjuntar casos de uso del sector retail

                > Ojo: Paula pidió que la propuesta no supere **dos páginas**. Mantengamos el detalle técnico en un anexo.
                """#
            ),
            doc(
                "d-entrevistas", "Notas de la entrevista con clientes",
                space: "personal", role: "owner", link: "none",
                about: "Notas personales de las entrevistas al plan Pyme.",
                by: "Camila Rojas",
                createdDaysAgo: 10, updatedHoursAgo: 2,
                markdown: #"""
                # Notas de la entrevista con clientes

                Notas personales de las cinco entrevistas con usuarios del **plan Pyme**. Aún no están ordenadas: las paso a limpio para la síntesis.

                ## Patrones que se repiten

                - Casi nadie usa la vista de calendario; prefieren la lista de **Inicio**.
                - Las actas se comparten como captura de pantalla por WhatsApp. _Duele._
                - Quieren saber **quién se comprometió a qué** sin abrir la reunión completa.

                ## Frases que anoté

                > «Lo que más me sirve es ver mis tareas vencidas apenas abro el canal.» — dueña de una pastelería en Ñuñoa

                > «Si la reunión no tiene agenda, la cancelo.» — jefe de operaciones de una distribuidora en Quilicura

                ## Ideas para explorar

                1. Un resumen diario con las tareas que vencen hoy.
                2. Un botón para enviar los acuerdos por mensaje directo al responsable.
                3. Plantillas de reunión por rubro: gastronomía, retail y servicios.

                ### Por hacer

                - [x] Transcribir las entrevistas 1 a 3
                - [ ] Transcribir las entrevistas 4 y 5
                - [ ] Preparar la síntesis para la revisión semanal
                """#
            ),
            doc(
                "d-metricas", "Métricas de activación (borrador)",
                space: "personal", role: "owner", link: "read",
                about: "Propuesta para medir cuándo una cuenta nueva empezó a usar Bardo.",
                by: "Camila Rojas",
                createdDaysAgo: 6, updatedHoursAgo: 20,
                markdown: #"""
                # Métricas de activación (borrador)

                Propuesta para medir si una cuenta nueva **realmente empezó a usar** Bardo. La comparto con enlace para recibir comentarios antes de la planificación de enero.

                ## Definición

                Una cuenta está _activada_ cuando, durante sus primeros 14 días:

                - crea al menos **un documento** con más de 100 palabras,
                - realiza **una reunión** con agenda, y
                - completa **tres tareas** asignadas a personas distintas.

                ## Cómo la calculamos

                La consulta vive en el repositorio de datos. Esta es la versión simplificada:

                ```sql
                select count(distinct cuenta_id) as activadas
                from eventos
                where dias_desde_alta <= 14
                group by cuenta_id
                having sum(es_documento) >= 1
                   and sum(es_reunion) >= 1
                   and sum(es_tarea_hecha) >= 3;
                ```

                ## Metas

                | Indicador | Hoy | Meta a junio |
                | --- | --- | --- |
                | Activación a 14 días | 18 % | 35 % |
                | Reuniones con agenda | 41 % | 60 % |

                ## Dudas abiertas

                1. ¿Contamos los documentos importados desde Discord?
                2. ¿Qué pasa con las cuentas que solo usan notas de voz?
                """#
            ),
            doc(
                "d-presupuesto", "Presupuesto 2027",
                space: "personal", role: "viewer", link: "read",
                about: "Presupuesto anual del equipo de producto. Solo lectura.",
                by: "Matías Fuentes",
                createdDaysAgo: 14, updatedHoursAgo: 3 * 24,
                markdown: #"""
                # Presupuesto 2027

                Documento de **solo lectura** para el equipo de producto. Los montos están en pesos chilenos e incluyen IVA.

                ## Resumen

                | Ítem | Monto anual | Observación |
                | --- | --- | --- |
                | Herramientas de diseño | $4.200.000 | Licencias para 6 personas |
                | Infraestructura | $9.800.000 | Incluye servidores en Santiago |
                | Investigación con usuarios | $2.400.000 | Incentivos para 40 entrevistas |
                | Eventos y comunidad | $3.100.000 | Dos encuentros presenciales |

                ## Supuestos

                - El tipo de cambio se calcula a **$950 por dólar**.
                - Las licencias se pagan de forma anual para obtener descuento.
                - El presupuesto de eventos _no_ incluye pasajes a regiones.

                ## Cambios respecto de 2026

                1. Infraestructura sube un 18 % por la app móvil.
                2. Investigación se duplica para cubrir el plan Pyme.

                > Para pedir cambios, escríbeme por mensaje directo antes del **15 de enero**. Después de esa fecha el presupuesto queda cerrado.
                """#
            ),
            doc(
                "d-minuta-octubre", "Minuta reunión directorio – octubre",
                about: "Acuerdos del directorio de octubre, ya cumplidos.",
                by: "Tomás Herrera",
                createdDaysAgo: 50, updatedHoursAgo: 12 * 24,
                archived: true,
                markdown: #"""
                # Minuta reunión directorio – octubre

                Minuta breve de la reunión mensual del directorio. La **archivamos** porque sus acuerdos ya se cumplieron, pero la dejamos como referencia para el informe anual.

                ## Asistentes

                - Camila Rojas
                - Tomás Herrera
                - Matías Fuentes

                ## Acuerdos

                1. Aprobar el piloto con Andes Retail.
                2. Postergar la integración con planillas externas.
                3. Contratar a una persona de soporte a medio tiempo.

                ## Próximos pasos

                - [x] Enviar la minuta al directorio
                - [x] Actualizar el roadmap con los acuerdos
                - [x] Publicar la oferta de soporte en el canal de empleos

                > La próxima reunión de directorio se agenda desde Reuniones, con la plantilla _Directorio mensual_.
                """#
            ),
        ]

        // Reuniones
        let soon = minuteNow.addingTimeInterval(25 * 60)
        let weekly = meeting(
            "m-semanal", "Revisión semanal de producto",
            start: soon, minutes: 45, status: "scheduled",
            host: "Camila Rojas",
            goal: "Revisar el avance del sprint, destrabar la propuesta a Andes Retail y acordar qué mostramos en la demo del viernes.",
            mentions: "@Camila @Tomás @Valentina @Diego @Javiera",
            blocks: [
                block("sw-b1", "Check-in y métricas de la semana", 10, leader: "Camila Rojas", participants: "Todo el equipo",
                      intro: "Cada persona comparte en una frase cómo llega y revisamos el tablero de activación.",
                      points: [point("sw-p1a", "Activación a 14 días", "Javiera", about: "Comparar con la semana anterior y con la meta de junio.")]),
                block("sw-b2", "Propuesta a Andes Retail", 15, leader: "Tomás Herrera", participants: "Camila, Tomás",
                      intro: "Revisar alcance y precio antes de enviarla.",
                      points: [point("sw-p2a", "Alcance del piloto", "Tomás"),
                               point("sw-p2b", "Precio y condiciones", "Camila", about: "Confirmar si el descuento aplica al contrato anual.")]),
                block("sw-b3", "Demo del viernes", 15, leader: "Diego Muñoz", participants: "Diego, Valentina",
                      points: [point("sw-p3a", "Qué funcionalidades mostramos", "Diego"),
                               point("sw-p3b", "Guion y datos de ejemplo", "Valentina")]),
                block("sw-b4", "Cierre y acuerdos", 5, leader: "Camila Rojas"),
            ]
        )

        let planning = meeting(
            "m-enero", "Planificación de enero",
            start: at(2, 10), minutes: 90, status: "scheduled",
            host: "Camila Rojas, Tomás Herrera",
            goal: "Definir los objetivos del sprint 16 y repartir el trabajo del onboarding 2.0 y del lanzamiento de enero.",
            mentions: "@Camila @Tomás @Valentina @Matías @Diego @Javiera",
            blocks: [
                block("pl-b1", "Contexto y objetivos del trimestre", 15, leader: "Camila Rojas", participants: "Todo el equipo",
                      intro: "Repaso del roadmap y de lo que aprendimos en las entrevistas."),
                block("pl-b2", "Onboarding 2.0", 30, leader: "Camila Rojas", participants: "Camila, Valentina, Diego",
                      points: [point("pl-p2a", "Métricas de activación", "Camila"),
                               point("pl-p2b", "Textos y pantallas nuevas", "Valentina"),
                               point("pl-p2c", "Estimación técnica", "Diego")]),
                breakBlock("pl-b3", 10),
                block("pl-b4", "Lanzamiento de enero", 25, leader: "Valentina Soto", participants: "Valentina, Matías",
                      points: [point("pl-p4a", "Campaña en redes", "Valentina"),
                               point("pl-p4b", "Soporte durante el lanzamiento", "Matías")]),
                block("pl-b5", "Compromisos", 10, leader: "Tomás Herrera",
                      intro: "Cada acuerdo sale con responsable y fecha."),
            ]
        )

        let retroDecisionsFailed: [MeetingDecision] = [
            decision("rt-d1", "Diego corrige el error al exportar a PDF antes del jueves.", owner: "Diego", ownerId: "u-diego", block: "rt-b3", point: "rt-p3a", triage: "task"),
            decision("rt-d2", "Las historias sin criterio de aceptación no entran al sprint.", owner: "Camila", ownerId: "demo-user", block: "rt-b3", point: "rt-p3b", triage: "dm"),
        ]
        let retroDecisionsNext: [MeetingDecision] = [
            decision("rt-d3", "Probamos la daily de 10 minutos durante dos semanas.", owner: "Tomás", ownerId: "u-tomas", block: "rt-b4", point: "rt-p4a"),
            decision("rt-d4", "Mover la retro a los lunes en la mañana.", owner: nil, ownerId: nil, block: "rt-b4", point: nil, triage: "discarded"),
        ]
        let retro = meeting(
            "m-retro", "Retro del sprint 14",
            start: retroStart, minutes: 60, status: "completed",
            host: "Camila Rojas",
            goal: "Mirar el sprint 14 sin buscar culpables: qué funcionó, qué no y qué probamos en el siguiente.",
            mentions: "@Camila @Tomás @Valentina @Diego @Javiera @Matías",
            blocks: [
                block("rt-b1", "Check-in", 5, leader: "Camila Rojas", participants: "Todo el equipo"),
                block("rt-b2", "Qué funcionó", 15, leader: "Camila Rojas", participants: "Todo el equipo",
                      points: [point("rt-p2a", "Entrega del nuevo editor", "Valentina", "done"),
                               point("rt-p2b", "Pruebas con usuarios del plan Pyme", "Javiera", "done")]),
                block("rt-b3", "Qué no funcionó", 20, leader: "Camila Rojas", participants: "Todo el equipo",
                      points: [point("rt-p3a", "Exportación a PDF", "Diego", "done", about: "Los documentos con tablas salen cortados."),
                               point("rt-p3b", "Historias a medio definir", "Camila", "done")],
                      decisions: retroDecisionsFailed),
                block("rt-b4", "Qué probamos ahora", 15, leader: "Tomás Herrera", participants: "Todo el equipo",
                      points: [point("rt-p4a", "Formato de la daily", "Tomás", "done"),
                               point("rt-p4b", "Rotación de quien facilita", "Matías", "skipped")],
                      decisions: retroDecisionsNext),
                block("rt-b5", "Cierre", 5, leader: "Camila Rojas"),
            ]
        )

        let kickoffDecisions: [MeetingDecision] = [
            decision("kk-d1", "Enviar la propuesta formal antes del viernes de la próxima semana.", owner: "Camila", ownerId: "demo-user", block: "kk-b3", point: "kk-p3a", triage: "task"),
            decision("kk-d2", "Andes Retail comparte la lista de las 12 tiendas del piloto.", owner: "Paula Riquelme", ownerId: nil, block: "kk-b3", point: "kk-p3a"),
        ]
        let kickoff = meeting(
            "m-kickoff", "Kickoff con Andes Retail",
            start: at(-9, 11), minutes: 60, status: "completed",
            host: "Tomás Herrera",
            goal: "Conocer al equipo de Andes Retail, entender cómo coordinan hoy las aperturas y acordar el alcance del piloto.",
            mentions: "@Tomás @Camila @Matías",
            blocks: [
                block("kk-b1", "Presentaciones", 10, leader: "Tomás Herrera", participants: "Estudio Norte y Andes Retail"),
                block("kk-b2", "Cómo trabajan hoy", 25, leader: "Paula Riquelme", participants: "Jefaturas de tienda",
                      points: [point("kk-p2a", "Aperturas de temporada", "Paula Riquelme", "done"),
                               point("kk-p2b", "Herramientas actuales", "Paula Riquelme", "done")]),
                block("kk-b3", "Alcance del piloto", 20, leader: "Tomás Herrera", participants: "Tomás, Camila",
                      points: [point("kk-p3a", "Tiendas participantes", "Tomás", "done")],
                      decisions: kickoffDecisions),
                block("kk-b4", "Próximos pasos", 5, leader: "Tomás Herrera"),
            ]
        )

        let live: [String: MeetingLiveState] = [
            retro.id: finished(retro, recordings: [
                recording("rt-r1", "Qué funcionó", seconds: 14 * 60 + 12, block: "Qué funcionó"),
                recording("rt-r2", "Exportación a PDF", seconds: 9 * 60 + 48, sources: "Micrófono + Audio del equipo", block: "Qué no funcionó", point: "Exportación a PDF"),
                recording("rt-r3", "Historias a medio definir", seconds: 8 * 60 + 5, block: "Qué no funcionó", point: "Historias a medio definir"),
                recording("rt-r4", "Formato de la daily", seconds: 6 * 60 + 30, block: "Qué probamos ahora", point: "Formato de la daily"),
            ]),
            kickoff.id: finished(kickoff, recordings: [], endedEarlyMinutes: -6),
        ]

        // Tareas
        let tags: [KanbanTag] = [
            KanbanTag(id: "t-cliente", name: "Cliente", color: DemoPalette.blue),
            KanbanTag(id: "t-bug", name: "Bug", color: DemoPalette.red),
            KanbanTag(id: "t-diseno", name: "Diseño", color: DemoPalette.purple),
            KanbanTag(id: "t-investigacion", name: "Investigación", color: DemoPalette.green),
            KanbanTag(id: "t-contenido", name: "Contenido", color: DemoPalette.yellow),
            KanbanTag(id: "t-infra", name: "Infra", color: DemoPalette.orange),
            KanbanTag(id: "t-marketing", name: "Marketing", color: DemoPalette.pink),
            KanbanTag(id: "t-docs", name: "Documentación", color: DemoPalette.gray),
        ]
        let projects: [KanbanProject] = [
            KanbanProject(id: "p-andes", name: "Andes Retail", color: DemoPalette.blue),
            KanbanProject(id: "p-onboarding", name: "Onboarding 2.0", color: DemoPalette.purple),
            KanbanProject(id: "p-lanzamiento", name: "Lanzamiento de enero", color: DemoPalette.yellow),
        ]
        let cards: [KanbanCard] = [
            card(4, "done", "Migrar planilla de inventario", to: "u-matias", tags: ["t-infra"],
                 createdDaysAgo: 40, completedDaysAgo: 30, archivedDaysAgo: 20),
            card(7, "done", "Cerrar el sprint 14", to: "demo-user", tags: ["t-docs"],
                 about: "Mover lo pendiente al sprint 15 y dejar el acta de la retro en Documentos.",
                 docs: ["d-acta-retro"], createdDaysAgo: 15, completedDaysAgo: 2),
            card(9, "done", "Publicar las notas de la versión 2.3", to: "u-valentina", tags: ["t-contenido"],
                 createdDaysAgo: 11, completedDaysAgo: 4),
            card(12, "doing", "Enviar propuesta a Andes Retail", to: "demo-user", due: -1, priority: "high",
                 tags: ["t-cliente"], project: "p-andes",
                 subtasks: [("Validar el alcance con Tomás", true), ("Revisar el precio con finanzas", true), ("Adjuntar casos de uso de retail", false)],
                 about: "Paula Riquelme espera la propuesta formal. Máximo dos páginas; el detalle técnico va en un anexo.",
                 docs: ["d-andes"], thread: "th-andes", createdDaysAgo: 8),
            card(14, "todo", "Corregir error al exportar a PDF", to: "u-diego", due: -3, priority: "urgent",
                 tags: ["t-bug"],
                 about: "Los documentos con tablas se cortan en la segunda página. Pasa en Safari y en Chrome.",
                 thread: "th-pdf", createdDaysAgo: 6),
            card(18, "todo", "Revisar textos del onboarding", to: "demo-user", due: 0,
                 tags: ["t-contenido", "t-diseno"], project: "p-onboarding",
                 subtasks: [("Pantalla de bienvenida", true), ("Invitar al equipo", false), ("Primer documento", false)],
                 about: "Revisar que el tono sea cercano y que cada pantalla tenga una sola acción principal.",
                 docs: ["d-onboarding"], createdDaysAgo: 5),
            card(19, "todo", "Confirmar sala para la demo con el cliente", to: "demo-user", due: 0, priority: "high",
                 tags: ["t-cliente"], project: "p-andes", createdDaysAgo: 3),
            card(21, "doing", "Preparar demo para la revisión semanal", to: "demo-user", due: 2, priority: "high",
                 project: "p-onboarding",
                 subtasks: [("Datos de ejemplo", true), ("Guion de 10 minutos", false), ("Probar en el iPhone", false), ("Plan B sin conexión", false)],
                 createdDaysAgo: 4),
            card(22, "todo", "Entrevistar a 5 usuarios del plan Pyme", to: "u-javiera", due: 5,
                 tags: ["t-investigacion"], project: "p-onboarding",
                 about: "Foco en las primeras dos semanas de uso. Incentivo: gift card de $15.000.",
                 docs: ["d-entrevistas"], createdDaysAgo: 9),
            card(24, "todo", "Definir métricas de activación", to: "demo-user", due: 12,
                 tags: ["t-investigacion"], project: "p-onboarding",
                 docs: ["d-metricas"], createdDaysAgo: 6),
            card(25, "todo", "Ordenar el backlog de bugs", to: "demo-user", priority: "low",
                 tags: ["t-bug"], createdDaysAgo: 18),
            card(27, "todo", "Actualizar la guía de estilos", priority: "low",
                 tags: ["t-diseno", "t-docs"],
                 about: "Sumar los nuevos estados vacíos y los textos de error.", createdDaysAgo: 7),
            card(28, "doing", "Migrar el servidor de pruebas a Santiago", to: "u-matias", due: 20,
                 tags: ["t-infra"], thread: "th-servidor", createdDaysAgo: 10),
            card(30, "todo", "Planificar la campaña de lanzamiento de enero", to: "u-valentina", due: 9,
                 tags: ["t-marketing"], project: "p-lanzamiento",
                 subtasks: [("Calendario de publicaciones", false), ("Piezas para Instagram", false)],
                 createdDaysAgo: 2),
        ]

        return ChannelData(
            documents: documents,
            meetings: [weekly, planning, retro, kickoff],
            live: live,
            board: Self.board(tags: tags, projects: projects),
            cards: cards
        )
    }
}

// MARK: Estudio Norte · #diseño

extension DemoStore {
    func seedDiseno() -> ChannelData {
        let documents: [BardoDocument] = [
            doc(
                "d-principios", "Principios del sistema de diseño",
                about: "Criterios para decidir entre dos propuestas visuales y tokens base.",
                by: "Tomás Herrera",
                createdDaysAgo: 90, updatedHoursAgo: 4 * 24,
                markdown: #"""
                # Principios del sistema de diseño

                Estos principios guían cada decisión visual de Estudio Norte. Cuando dos opciones parezcan igual de buenas, elige la que **respete más estos puntos**.

                ## 1. Claridad antes que decoración

                Cada elemento debe ayudar a entender o a actuar. Si un adorno no cumple ninguna de las dos funciones, se va.

                ## 2. Contraste suficiente, siempre

                El texto normal necesita un contraste mínimo de **4,5:1** y el texto grande, de 3:1. Revisa con la herramienta de [contraste de WebAIM](https://webaim.org/resources/contrastchecker/).

                ## 3. Un solo acento por pantalla

                El color de acento marca la acción principal. _Si todo es importante, nada lo es._

                ## Tokens base

                | Token | Valor | Uso |
                | --- | --- | --- |
                | `color.accent` | #5865F2 | Acción principal y enlaces |
                | `color.danger` | #ED4245 | Errores y acciones destructivas |
                | `space.m` | 16 px | Separación entre bloques |
                | `radius.card` | 12 px | Tarjetas y hojas |

                ## Cómo proponer un cambio

                1. Abre una tarea en el tablero de #diseño con la etiqueta _Sistema_.
                2. Adjunta el antes y el después.
                3. Preséntalo en el comité de diseño del mes.

                > Los tokens se cambian en un solo lugar. Nunca escribas un color a mano en un componente.
                """#
            ),
            doc(
                "d-critica-pago", "Crítica de diseño: flujo de pago",
                about: "Material de apoyo para la crítica del nuevo flujo de pago.",
                by: "Tomás Herrera", editedBy: "Javiera Pérez",
                createdDaysAgo: 3, updatedHoursAgo: 1,
                markdown: #"""
                # Crítica de diseño: flujo de pago

                Documento de apoyo para la crítica de hoy. Revisamos el **nuevo flujo de pago** de la app móvil antes de pasarlo a desarrollo.

                ## Qué cambia

                - El pago pasa de **cuatro pantallas a dos**.
                - Agregamos _Webpay_ y transferencia como opciones principales.
                - El resumen de la compra queda fijo arriba mientras eliges el medio de pago.

                ## Preguntas para la crítica

                1. ¿Se entiende el total antes de confirmar?
                2. ¿Los errores de tarjeta explican qué hacer después?
                3. ¿El botón «Pagar» se lee bien con tamaños de texto grandes?

                ## Estados que revisamos

                - [x] Carga inicial
                - [x] Pago aprobado
                - [ ] Pago rechazado por el banco
                - [ ] Sin conexión a mitad del pago

                ## Datos del flujo actual

                | Paso | Abandono |
                | --- | --- |
                | Carrito | 12 % |
                | Datos de despacho | 21 % |
                | Medio de pago | 34 % |

                ## Enlaces

                - [Prototipo en Figma](https://www.figma.com/proto/estudio-norte/pago-movil)
                - [Textos de error propuestos](https://bardo.cl/docs/errores-pago)

                > Regla de la crítica: comentamos el diseño, no a la persona. Cada comentario termina en una pregunta o en una propuesta.
                """#
            ),
            doc(
                "d-checklist-a11y", "Checklist de accesibilidad",
                about: "Lo que revisamos antes de dar por terminada una pantalla.",
                by: "Camila Rojas",
                createdDaysAgo: 30, updatedHoursAgo: 6 * 24,
                markdown: #"""
                # Checklist de accesibilidad

                Lista que revisamos antes de dar por terminada **cualquier pantalla**. Si un punto no aplica, se marca igual y se explica por qué.

                ## Texto y lectura

                - [x] El texto escala con el tamaño de letra del sistema
                - [x] Ningún texto queda cortado en tamaños de accesibilidad
                - [ ] Las etiquetas de los íconos se leen bien con VoiceOver

                ## Color y contraste

                - [x] Contraste mínimo de 4,5:1 en texto normal
                - [ ] El estado de error no depende **solo** del color

                ## Interacción

                1. Los objetivos táctiles miden al menos 44 × 44 puntos.
                2. Todo lo que se hace con un gesto también se puede hacer con un botón.
                3. Las animaciones respetan la opción _Reducir movimiento_.

                ## Herramientas

                - **Accessibility Inspector** de Xcode para revisar etiquetas y orden de lectura.
                - La opción `Inversión inteligente` para detectar imágenes que se invierten mal.
                - El [manual de accesibilidad de Apple](https://developer.apple.com/accessibility/) para dudas puntuales.

                > La accesibilidad no es una etapa final: es parte de la definición de «hecho».
                """#
            ),
            doc(
                "d-campana-verano", "Referencias para la campaña de verano",
                space: "personal", role: "editor", link: "edit",
                about: "Ideas y mensajes para la campaña de enero. Puedes editar.",
                by: "Valentina Soto",
                createdDaysAgo: 5, updatedHoursAgo: 9,
                markdown: #"""
                # Referencias para la campaña de verano

                Tablero de ideas que comparto contigo para la campaña de enero. **Puedes editar**: agrega tus referencias al final.

                ## Tono

                - Cercano y con humor, sin chilenismos forzados.
                - Fotos reales de equipos trabajando, nada de bancos de imágenes.

                ## Referencias

                1. Campaña de una cafetería de Valparaíso que muestra a sus baristas en el turno de la mañana.
                2. Serie de videos cortos de una pyme de Concepción contando su semana.
                3. Afiches tipográficos con frases de clientes reales.

                ## Mensajes que probamos

                | Mensaje | Público | Canal |
                | --- | --- | --- |
                | «Tus reuniones, con acta y sin drama» | Pymes | Instagram |
                | «Lo que se acuerda en Discord, se cumple» | Comunidades | Discord |

                ## Pendientes

                - [ ] Elegir dos mensajes para probar en enero
                - [ ] Cotizar la sesión de fotos
                - [x] Pedir permiso a los clientes para usar sus frases
                """#
            ),
        ]

        // Reunión en curso: empezó hace unos 20 minutos.
        let liveStart = minuteNow.addingTimeInterval(-20 * 60)
        let critiqueDecisions1: [MeetingDecision] = [
            decision("cr-d2", "Javiera comparte la tasa de abandono por paso antes del viernes.", owner: "Javiera", ownerId: "u-javiera", block: "cr-b1", point: "cr-p1b"),
        ]
        let critiqueDecisions2: [MeetingDecision] = [
            decision("cr-d1", "El resumen de la compra queda fijo arriba en todas las pantallas del pago.", owner: "Tomás", ownerId: "u-tomas", block: "cr-b2", point: "cr-p2a"),
        ]
        let critique = meeting(
            "m-critica", "Crítica de diseño · Flujo de pago",
            start: liveStart, minutes: 60, status: "in_progress",
            host: "Tomás Herrera",
            goal: "Revisar el nuevo flujo de pago de la app móvil y decidir qué ajustes entran antes de pasarlo a desarrollo.",
            mentions: "@Tomás @Camila @Diego @Javiera",
            blocks: [
                block("cr-b1", "Check-in y contexto", 10, leader: "Tomás Herrera", participants: "Todo el equipo",
                      intro: "Para qué es la crítica y qué decisiones necesitamos hoy.",
                      points: [point("cr-p1a", "Objetivo de la crítica", "Tomás"),
                               point("cr-p1b", "Métricas del flujo actual", "Javiera")],
                      decisions: critiqueDecisions1),
                block("cr-b2", "Revisión del flujo de pago", 30, leader: "Tomás Herrera", participants: "Camila, Diego, Javiera",
                      intro: "Recorremos el prototipo pantalla por pantalla.",
                      points: [point("cr-p2a", "Resumen de la compra", "Tomás"),
                               point("cr-p2b", "Medios de pago y Webpay", "Camila"),
                               point("cr-p2c", "Errores de tarjeta", "Javiera")],
                      decisions: critiqueDecisions2),
                block("cr-b3", "Accesibilidad y tamaños de texto", 10, leader: "Diego Muñoz",
                      points: [point("cr-p3a", "Botón «Pagar» con texto grande", "Diego")]),
                block("cr-b4", "Cierre y próximos pasos", 10, leader: "Tomás Herrera"),
            ]
        )
        let critiqueLive = MeetingLiveState(
            status: "running",
            sessionStartedAt: Self.ms(liveStart),
            sessionEndedAt: nil,
            liveActiveBlockId: "cr-b2",
            liveActivePointId: "cr-p2b",
            pointStatuses: [
                "cr-p1a": "done",
                "cr-p1b": "done",
                "cr-p2a": "done",
                "cr-p2b": "active",
                "cr-p2c": "pending",
                "cr-p3a": "pending",
            ],
            decisions: critiqueDecisions1 + critiqueDecisions2,
            recordings: [recording("cr-r1", "Check-in y contexto", seconds: 9 * 60 + 41, block: "Check-in y contexto")]
        )

        let committee = meeting(
            "m-comite", "Comité de diseño mensual",
            start: at(5, 15), minutes: 60, status: "scheduled",
            host: "Tomás Herrera",
            goal: "Revisar el estado del sistema de diseño y decidir qué propuestas de cambio aprobamos este mes.",
            mentions: "@Tomás @Camila @Diego @Valentina",
            blocks: [
                block("cm-b1", "Estado del sistema de diseño", 20, leader: "Tomás Herrera",
                      points: [point("cm-p1a", "Componentes nuevos del mes", "Tomás")]),
                block("cm-b2", "Propuestas de cambio", 30, leader: "Tomás Herrera", participants: "Diego, Camila",
                      points: [point("cm-p2a", "Nuevo color para alertas", "Diego"),
                               point("cm-p2b", "Íconos de la app móvil", "Camila")]),
                block("cm-b3", "Cierre", 10, leader: "Tomás Herrera"),
            ]
        )

        let auditDecisions: [MeetingDecision] = [
            decision("au-d1", "Camila audita el contraste de los botones secundarios esta semana.", owner: "Camila", ownerId: "demo-user", block: "au-b2", point: "au-p2a", triage: "task"),
            decision("au-d2", "Toda pantalla nueva pasa la checklist de accesibilidad antes de cerrarse.", owner: "Tomás", ownerId: "u-tomas", block: "au-b2", point: "au-p2a", triage: "dm"),
        ]
        let audit = meeting(
            "m-accesibilidad", "Revisión de accesibilidad",
            start: at(-6, 12), minutes: 45, status: "completed",
            host: "Camila Rojas",
            goal: "Repasar los hallazgos de la auditoría de accesibilidad y priorizar las correcciones.",
            mentions: "@Camila @Tomás @Diego",
            blocks: [
                block("au-b1", "Hallazgos de la auditoría", 25, leader: "Camila Rojas",
                      points: [point("au-p1a", "Contraste de botones secundarios", "Camila", "done"),
                               point("au-p1b", "Etiquetas de VoiceOver", "Diego", "done")]),
                block("au-b2", "Plan de corrección", 20, leader: "Camila Rojas",
                      points: [point("au-p2a", "Prioridades para el sprint", "Camila", "done")],
                      decisions: auditDecisions),
            ]
        )

        let tags: [KanbanTag] = [
            KanbanTag(id: "t-a11y", name: "Accesibilidad", color: DemoPalette.green),
            KanbanTag(id: "t-ux-writing", name: "UX writing", color: DemoPalette.yellow),
            KanbanTag(id: "t-sistema", name: "Sistema", color: DemoPalette.purple),
        ]
        let projects: [KanbanProject] = [
            KanbanProject(id: "p-checkout", name: "Checkout móvil", color: DemoPalette.pink),
        ]
        let cards: [KanbanCard] = [
            card(2, "done", "Actualizar la paleta de colores en los tokens", to: "u-tomas", tags: ["t-sistema"],
                 createdDaysAgo: 20, completedDaysAgo: 8),
            card(3, "doing", "Auditar contraste de los botones secundarios", to: "demo-user", due: 1, priority: "high",
                 tags: ["t-a11y"],
                 subtasks: [("Botones en fondo claro", true), ("Botones en fondo oscuro", false)],
                 docs: ["d-checklist-a11y"], createdDaysAgo: 6),
            card(5, "doing", "Prototipo del flujo de pago en Figma", to: "u-tomas", due: 0, priority: "high",
                 project: "p-checkout", docs: ["d-critica-pago"], createdDaysAgo: 9),
            card(6, "todo", "Definir estados vacíos de la app móvil", to: "demo-user", due: 6,
                 tags: ["t-ux-writing"],
                 about: "Un texto que explique qué va ahí y una acción para empezar.", createdDaysAgo: 4),
            card(8, "todo", "Exportar íconos como símbolos personalizados", to: "u-diego", priority: "low",
                 tags: ["t-sistema"], createdDaysAgo: 12),
            card(9, "todo", "Revisar textos de error del checkout", to: "u-javiera", due: -2, priority: "urgent",
                 tags: ["t-ux-writing"], project: "p-checkout", thread: "th-errores", createdDaysAgo: 7),
        ]

        return ChannelData(
            documents: documents,
            meetings: [critique, committee, audit],
            live: [critique.id: critiqueLive, audit.id: finished(audit, recordings: [
                recording("au-r1", "Hallazgos de la auditoría", seconds: 22 * 60 + 15, block: "Hallazgos de la auditoría"),
            ])],
            board: Self.board(tags: tags, projects: projects),
            cards: cards
        )
    }
}

// MARK: Estudio Norte · #daily (voz)

extension DemoStore {
    func seedDaily() -> ChannelData {
        var meetings: [Meeting] = []
        var live: [String: MeetingLiveState] = [:]
        let calendar = self.calendar
        let current = Date()
        var lastFinished: String?

        for offset in -5...4 {
            let start = at(offset, 9, 30)
            let weekday = calendar.component(.weekday, from: start)
            guard weekday != 1, weekday != 7 else { continue }
            let day = BardoDates.dayISO(start, in: timeZone)
            let end = start.addingTimeInterval(15 * 60)
            let status = end <= current ? "completed" : (start <= current ? "in_progress" : "scheduled")
            let done = status == "completed"
            let prefix = "dl-\(day)"
            // Un día alguien no alcanzó a pasar.
            let skipped = done && offset == -3

            let item = meeting(
                "m-daily-\(day)", "Daily de producto",
                start: start, minutes: 15, status: status,
                host: "Camila Rojas",
                goal: "Quince minutos para sincronizar avances y destrabar bloqueos. Sin presentaciones ni pantallas compartidas.",
                mentions: "@Camila @Tomás @Valentina @Diego @Javiera",
                blocks: [
                    block("\(prefix)-b1", "Ronda de avances", 10, leader: "Camila Rojas", participants: "Todo el equipo",
                          intro: "Cada persona responde: qué terminé, qué sigue y si algo me bloquea.",
                          points: [
                              point("\(prefix)-p1", "Avance de Camila", "Camila", done ? "done" : "pending"),
                              point("\(prefix)-p2", "Avance de Tomás", "Tomás", done ? "done" : "pending"),
                              point("\(prefix)-p3", "Avance de Valentina", "Valentina", skipped ? "skipped" : (done ? "done" : "pending")),
                              point("\(prefix)-p4", "Avance de Diego", "Diego", done ? "done" : "pending"),
                              point("\(prefix)-p5", "Avance de Javiera", "Javiera", done ? "done" : "pending"),
                          ]),
                    block("\(prefix)-b2", "Bloqueos", 5, leader: "Camila Rojas"),
                ]
            )
            if done { lastFinished = item.id }
            if status == "in_progress" {
                live[item.id] = MeetingLiveState(
                    status: "running",
                    sessionStartedAt: Self.ms(start),
                    liveActiveBlockId: "\(prefix)-b1",
                    liveActivePointId: "\(prefix)-p2",
                    pointStatuses: ["\(prefix)-p1": "done", "\(prefix)-p2": "active"],
                    decisions: [],
                    recordings: []
                )
            }
            meetings.append(item)
        }

        // La última daily terminada dejó un acuerdo.
        if let id = lastFinished, let index = meetings.firstIndex(where: { $0.id == id }) {
            var item = meetings[index]
            if var blocks = item.blocks, blocks.count > 1 {
                let prefix = blocks[1].id.replacingOccurrences(of: "-b2", with: "")
                blocks[1].decisions = [
                    decision("\(prefix)-d1", "Diego revisa hoy el error del PDF con Matías.", owner: "Diego", ownerId: "u-diego", block: blocks[1].id, point: nil, triage: "task"),
                ]
                item.blocks = blocks
                meetings[index] = item
            }
        }
        for item in meetings where item.status == "completed" {
            live[item.id] = finished(item, endedEarlyMinutes: 2)
        }

        return ChannelData(meetings: meetings, live: live, board: Self.board())
    }
}
#endif
