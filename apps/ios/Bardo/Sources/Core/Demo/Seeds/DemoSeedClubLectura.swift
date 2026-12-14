#if DEBUG || BARDO_DEMO
import Foundation

// MARK: Club de Lectura Valparaíso

extension DemoStore {
    func seedLibros() -> ChannelData {
        let documents: [BardoDocument] = [
            doc(
                "d-amortajada", "Notas de lectura: «La amortajada»",
                about: "Notas del club sobre la novela de María Luisa Bombal.",
                by: "Ignacia Contreras", editedBy: "Camila Rojas",
                createdDaysAgo: 18, updatedHoursAgo: 7,
                markdown: #"""
                # Notas de lectura: «La amortajada»

                Notas del club para el encuentro de diciembre. Cualquiera puede sumar ideas; firmen con su nombre entre paréntesis.

                ## Datos del libro

                - **Autora:** María Luisa Bombal (Viña del Mar, 1910)
                - **Publicación:** 1938
                - **Extensión:** novela breve, se lee en dos o tres tardes

                ## Primeras impresiones

                La narradora observa su propio velorio y, desde ahí, recorre su vida y sus amores. Lo que más nos llamó la atención es **el tono**: no hay drama exagerado, sino una calma extraña que lo vuelve todo más inquietante. (Ignacia)

                La naturaleza está siempre presente: la lluvia, el bosque, la tierra húmeda. _Casi funciona como otro personaje._ (Camila)

                ## Temas para conversar

                1. La mirada femenina en la literatura chilena de los años treinta.
                2. El silencio como forma de rebeldía.
                3. ¿Qué cambia al leerla hoy, casi noventa años después?

                ## Lecturas complementarias

                - «La última niebla», de la misma autora.
                - La [colección sobre Bombal en Memoria Chilena](https://www.memoriachilena.gob.cl).

                ### Antes del encuentro

                - [x] Conseguir ejemplares en la biblioteca
                - [ ] Elegir un fragmento para leer en voz alta
                - [ ] Traer una pregunta cada una y cada uno
                """#
            ),
            doc(
                "d-calendario-lecturas", "Calendario de lecturas 2027",
                about: "Propuesta de libros por mes, para votar en enero.",
                by: "Ignacia Contreras",
                createdDaysAgo: 25, updatedHoursAgo: 2 * 24,
                markdown: #"""
                # Calendario de lecturas 2027

                Propuesta de lecturas para el próximo año. **Votamos en el encuentro de este mes**; la tabla se ajusta con el resultado.

                | Mes | Libro | Propone |
                | --- | --- | --- |
                | Enero | «Space Invaders», Nona Fernández | Ignacia |
                | Febrero | Vacaciones: lectura libre | Todo el club |
                | Marzo | «Sangre en el ojo», Lina Meruane | Camila |
                | Abril y mayo | «Los detectives salvajes», Roberto Bolaño | Rodrigo |
                | Junio | «Desierto sonoro», Valeria Luiselli | Fernanda |

                ## Reglas del club

                1. Los libros deben conseguirse en bibliotecas públicas o de segunda mano.
                2. Alternamos autoras y autores chilenos con el resto de Latinoamérica.
                3. Si un libro tiene más de 400 páginas, le damos **dos meses**.

                ## Dónde nos juntamos

                El primer jueves de cada mes a las **19:30** en la Biblioteca Santiago Severín, en Valparaíso. Si llueve fuerte, nos conectamos por el canal de voz _#encuentros_.

                > Propuestas nuevas: déjenlas en #recomendaciones con una línea de por qué vale la pena.
                """#
            ),
            doc(
                "d-mis-subrayados", "Mis preguntas para el encuentro",
                space: "personal", role: "owner", link: "none",
                about: "Preguntas personales para llevar al encuentro.",
                by: "Camila Rojas",
                createdDaysAgo: 4, updatedHoursAgo: 30,
                markdown: #"""
                # Mis preguntas para el encuentro

                Apuntes **solo para mí**. Los paso a las notas del club si alguna pregunta da para conversar.

                ## Sobre la estructura

                - ¿Por qué la autora elige una narradora que ya murió? ¿Qué gana la historia con esa distancia?
                - Los saltos en el tiempo se sienten como recuerdos que aparecen solos. _¿Es intencional que no haya fechas?_

                ## Sobre los personajes

                1. ¿Alguno de los hombres de la novela cambia de verdad?
                2. ¿Qué papel tiene la hija en el final?

                ## Para leer en voz alta

                Quiero proponer el capítulo de la lluvia. Es corto y se presta para leerlo entre dos personas.

                - [x] Marcar el capítulo con un papelito
                - [ ] Practicar la lectura una vez en voz alta
                """#
            ),
        ]

        let monthly = meeting(
            "m-encuentro-mensual", "Encuentro mensual: «La amortajada»",
            start: at(4, 19, 30), minutes: 90, status: "scheduled",
            host: "Ignacia Contreras",
            goal: "Comentar «La amortajada» y votar el libro de enero.",
            mentions: "@Ignacia @Camila @Rodrigo @Fernanda @Sofía",
            blocks: [
                block("en-b1", "Ronda de impresiones", 30, leader: "Ignacia Contreras", participants: "Todo el club",
                      intro: "Cada persona comparte en dos minutos qué le dejó el libro.",
                      points: [point("en-p1a", "Primeras impresiones", "Todo el club")]),
                block("en-b2", "Lectura en voz alta", 20, leader: "Camila Rojas",
                      points: [point("en-p2a", "Fragmento elegido", "Camila")]),
                breakBlock("en-b3", 10),
                block("en-b4", "Votación del libro de enero", 20, leader: "Ignacia Contreras",
                      points: [point("en-p4a", "Propuestas del calendario", "Ignacia")]),
                block("en-b5", "Cierre", 10, leader: "Ignacia Contreras"),
            ]
        )

        let cards: [KanbanCard] = [
            card(1, "todo", "Reservar la sala de la Biblioteca Severín", to: "u-ignacia", due: 2, priority: "high",
                 about: "Pedir la sala del segundo piso, con 15 sillas.", createdDaysAgo: 9),
            card(2, "todo", "Llevar la lista de asistencia", to: "demo-user", due: 4, createdDaysAgo: 19),
            card(3, "done", "Conseguir ejemplares en la feria de libros usados", to: "u-rodrigo",
                 subtasks: [("Plaza Victoria", true), ("Librería del cerro Alegre", true)],
                 createdDaysAgo: 18, completedDaysAgo: 10),
        ]

        return ChannelData(documents: documents, meetings: [monthly], board: Self.board(), cards: cards)
    }

    func seedRecomendaciones() -> ChannelData {
        let list = doc(
            "d-recomendaciones", "Recomendaciones del club",
            about: "Lista viva de libros recomendados por el club.",
            by: "Fernanda Lagos", editedBy: "Ignacia Contreras",
            createdDaysAgo: 120, updatedHoursAgo: 8 * 24,
            markdown: #"""
            # Recomendaciones del club

            Lista viva de libros que alguien del club leyó y recomienda. Agrega el tuyo con **título, autora o autor y una línea** de por qué.

            ## Novela

            - **«Formas de volver a casa»**, Alejandro Zambra. Corta, tierna y muy de los ochenta en Maipú. (Camila)
            - **«La dimensión desconocida»**, Nona Fernández. Dura, necesaria y muy bien escrita. (Ignacia)
            - **«Nefando»**, Mónica Ojeda. Incómoda a propósito; no es para todo el mundo. (Fernanda)

            ## Cuento

            - **«Ayer»**, Juan Emar. Raro en el mejor sentido; para leer de a poco. (Rodrigo)

            ## Poesía

            - **«Desolación»**, Gabriela Mistral. Para leer en voz alta en algún encuentro. (Fernanda)

            ## Ya leídos por el club

            1. «Patria», Fernando Aramburu
            2. «Mala onda», Alberto Fuguet
            3. «La amortajada», María Luisa Bombal _(este mes)_

            ## Cómo sumar una recomendación

            - [x] Revisa que no esté repetida en esta lista
            - [ ] Agrega tu línea en la sección que corresponda
            - [ ] Avisa en el canal para que alguien la comente

            > ¿No sabes qué leer? Pregunta en el canal: siempre hay alguien con un libro para prestar.
            """#
        )
        return ChannelData(documents: [list], board: Self.board())
    }

    func seedEncuentros() -> ChannelData {
        let novemberDecisions: [MeetingDecision] = [
            decision("nv-d1", "El libro de diciembre es «La amortajada», de María Luisa Bombal.", owner: "Ignacia", ownerId: "u-ignacia", block: "nv-b3", point: "nv-p3a"),
            decision("nv-d2", "Camila lleva la lista de asistencia del club.", owner: "Camila", ownerId: "demo-user", block: "nv-b3", point: "nv-p3a", triage: "task"),
        ]
        let november = meeting(
            "m-encuentro-noviembre", "Encuentro de noviembre: «Patria»",
            start: at(-19, 19), minutes: 90, status: "completed",
            host: "Ignacia Contreras",
            goal: "Conversar «Patria» y elegir la lectura de diciembre.",
            mentions: "@Ignacia @Camila @Rodrigo @Fernanda",
            blocks: [
                block("nv-b1", "Impresiones generales", 40, leader: "Ignacia Contreras", participants: "Todo el club",
                      points: [point("nv-p1a", "Las dos familias y el pueblo", "Ignacia", "done"),
                               point("nv-p1b", "La serie frente al libro", "Rodrigo", "done")]),
                breakBlock("nv-b2", 10),
                block("nv-b3", "Votación de diciembre", 20, leader: "Camila Rojas",
                      points: [point("nv-p3a", "Propuestas", "Camila", "done")],
                      decisions: novemberDecisions),
                block("nv-b4", "Cierre", 10, leader: "Ignacia Contreras"),
            ]
        )
        let summer = meeting(
            "m-encuentro-verano", "Encuentro virtual: lecturas de verano",
            start: at(9, 19), minutes: 60, status: "scheduled",
            host: "Fernanda Lagos",
            goal: "Compartir qué vamos a leer en vacaciones y armar una lista común.",
            mentions: "@Fernanda @Camila @Ignacia",
            blocks: [
                block("vr-b1", "Ronda de propuestas", 40, leader: "Fernanda Lagos", participants: "Todo el club",
                      points: [point("vr-p1a", "Un libro por persona", "Todo el club")]),
                block("vr-b2", "Lista común", 20, leader: "Fernanda Lagos"),
            ]
        )
        return ChannelData(
            meetings: [summer, november],
            live: [november.id: finished(november, recordings: [
                recording("nv-r1", "Impresiones generales", seconds: 38 * 60 + 40, block: "Impresiones generales"),
                recording("nv-r2", "Votación de diciembre", seconds: 12 * 60 + 5, block: "Votación de diciembre", point: "Propuestas"),
            ])],
            board: Self.board()
        )
    }
}
#endif
