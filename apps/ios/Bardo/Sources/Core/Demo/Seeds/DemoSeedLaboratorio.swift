#if DEBUG || BARDO_DEMO
import Foundation

// MARK: Laboratorio Abierto

extension DemoStore {
    func seedProyectos() -> ChannelData {
        let tags: [KanbanTag] = [
            KanbanTag(id: "t-hardware", name: "Hardware", color: DemoPalette.orange),
            KanbanTag(id: "t-software", name: "Software", color: DemoPalette.blue),
            KanbanTag(id: "t-documentacion", name: "Documentación", color: DemoPalette.gray),
            KanbanTag(id: "t-bug", name: "Bug", color: DemoPalette.red),
            KanbanTag(id: "t-comunidad", name: "Comunidad", color: DemoPalette.green),
            KanbanTag(id: "t-compras", name: "Compras", color: DemoPalette.yellow),
        ]
        let projects: [KanbanProject] = [
            KanbanProject(id: "p-estacion", name: "Estación meteorológica", color: DemoPalette.green),
            KanbanProject(id: "p-impresora", name: "Impresora 3D comunitaria", color: DemoPalette.orange),
            KanbanProject(id: "p-sitio", name: "Sitio web", color: DemoPalette.purple),
        ]
        let board = Self.board(
            columns: [("todo", "Por hacer", false), ("doing", "En curso", false), ("review", "En revisión", false), ("done", "Hecho", true)],
            tags: tags,
            projects: projects
        )
        let cards: [KanbanCard] = [
            card(9, "done", "Cambiar la boquilla de la impresora", to: "u-fernanda", tags: ["t-hardware"], project: "p-impresora",
                 createdDaysAgo: 14, completedDaysAgo: 6),
            card(10, "done", "Soldar la placa de pruebas del ESP32", to: "demo-user", tags: ["t-hardware"], project: "p-estacion",
                 createdDaysAgo: 20, completedDaysAgo: 9),
            card(11, "doing", "Calibrar el sensor BME280 de la estación", to: "demo-user", due: 0, priority: "high",
                 tags: ["t-hardware"], project: "p-estacion",
                 subtasks: [("Comparar con la estación de la Armada", true), ("Ajustar el offset de temperatura", false), ("Dejar registro en #hardware", false)],
                 about: "La temperatura marca 1,5 °C de más al mediodía. Probar con la caja ventilada.",
                 docs: ["d-estacion"], createdDaysAgo: 5),
            card(12, "review", "Diseñar carcasa impresa para la estación", to: "u-fernanda", due: 1,
                 tags: ["t-hardware"], project: "p-estacion", thread: "th-carcasa", createdDaysAgo: 8),
            card(13, "todo", "Corregir lecturas negativas del pluviómetro", to: "u-rodrigo", due: -4, priority: "urgent",
                 tags: ["t-bug", "t-hardware"], project: "p-estacion",
                 about: "Aparecen cuando el cable pasa junto a la fuente. Probar con cable blindado.",
                 docs: ["d-estacion"], createdDaysAgo: 10),
            card(14, "review", "Escribir la guía de uso de la impresora 3D", to: "demo-user", due: 3,
                 tags: ["t-documentacion"], project: "p-impresora", docs: ["d-impresora"], createdDaysAgo: 7),
            card(15, "todo", "Comprar filamento PETG (2 rollos)", to: "u-fernanda", due: -1, priority: "high",
                 tags: ["t-compras"], project: "p-impresora", createdDaysAgo: 4),
            card(16, "todo", "Publicar los datos de la estación en el sitio", to: "u-rodrigo", due: 10,
                 tags: ["t-software"], project: "p-sitio", createdDaysAgo: 3),
            card(17, "todo", "Organizar jornada de puertas abiertas", to: "demo-user", due: 15,
                 tags: ["t-comunidad"],
                 subtasks: [("Fecha y horario", false), ("Afiche", false), ("Inscripciones", false)],
                 createdDaysAgo: 2),
            card(18, "doing", "Migrar el sitio a un generador estático", to: "u-rodrigo",
                 tags: ["t-software"], project: "p-sitio", thread: "th-sitio", createdDaysAgo: 16),
            card(19, "todo", "Inventario de componentes del pañol", priority: "low",
                 tags: ["t-documentacion"], createdDaysAgo: 22),
        ]
        return ChannelData(board: board, cards: cards)
    }

    func seedHardware() -> ChannelData {
        let documents: [BardoDocument] = [
            doc(
                "d-estacion", "Estación meteorológica: cableado y sensores",
                about: "Componentes, conexiones y código de lectura de la estación.",
                by: "Rodrigo Saavedra", editedBy: "Camila Rojas",
                createdDaysAgo: 35, updatedHoursAgo: 4,
                markdown: #"""
                # Estación meteorológica: cableado y sensores

                Documentación técnica de la estación que instalamos en la azotea del laboratorio. Mide **temperatura, humedad, presión y lluvia** cada cinco minutos.

                ## Componentes

                - Placa **ESP32 DevKit v1**
                - Sensor `BME280` (temperatura, humedad y presión) por I2C
                - Pluviómetro de balancín con interruptor reed
                - Panel solar de 6 V y batería 18650

                ## Conexiones

                | Componente | Pin del ESP32 | Nota |
                | --- | --- | --- |
                | BME280 SDA | GPIO 21 | Resistencia pull-up de 4,7 kΩ |
                | BME280 SCL | GPIO 22 | Misma resistencia |
                | Pluviómetro | GPIO 27 | Interrupción por flanco de bajada |
                | Divisor de batería | GPIO 34 | Solo entrada analógica |

                ## Lectura del sensor

                ```cpp
                #include <Adafruit_BME280.h>

                Adafruit_BME280 bme;

                void setup() {
                  Serial.begin(115200);
                  if (!bme.begin(0x76)) {
                    Serial.println("No se encontró el BME280");
                  }
                }

                void loop() {
                  float temperatura = bme.readTemperature();
                  float humedad = bme.readHumidity();
                  Serial.printf("T: %.1f C  H: %.0f %%\n", temperatura, humedad);
                  delay(300000); // cada cinco minutos
                }
                ```

                ## Problemas conocidos

                1. El pluviómetro marca **lecturas negativas** cuando el cable pasa junto a la fuente. Ver la tarea #13 en #proyectos.
                2. Con la niebla de la mañana la humedad se queda en 100 % por horas: _es normal en el BME280_.

                > Antes de abrir la caja, desconecta el panel solar. La batería sigue alimentando la placa.
                """#
            ),
            doc(
                "d-impresora", "Impresora 3D comunitaria: perfiles de impresión",
                about: "Perfiles probados por material, preparación y mantención.",
                by: "Fernanda Lagos",
                createdDaysAgo: 60, updatedHoursAgo: 6 * 24,
                markdown: #"""
                # Impresora 3D comunitaria: perfiles de impresión

                Perfiles probados en la **Prusa MK3S** del laboratorio. Si cambias un valor, anota el resultado aquí para que otras personas no repitan la prueba.

                ## Perfiles recomendados

                | Material | Boquilla | Cama | Velocidad | Uso |
                | --- | --- | --- | --- | --- |
                | PLA | 215 °C | 60 °C | 60 mm/s | Prototipos y piezas de exhibición |
                | PETG | 240 °C | 85 °C | 45 mm/s | Carcasas para exterior |
                | TPU | 230 °C | 50 °C | 25 mm/s | Topes y piezas flexibles |

                ## Antes de imprimir

                1. Limpia la cama con alcohol isopropílico.
                2. Revisa que el filamento esté seco: el PETG absorbe humedad muy rápido en Valparaíso.
                3. Reserva la impresora en el tablero de #proyectos con tu nombre y el tiempo estimado.

                ## Encabezado del G-code

                Exporta con este encabezado para saber quién imprimió cada pieza:

                ```gcode
                ; laboratorio-abierto
                ; autor: tu-nombre
                M117 Imprimiendo...
                ```

                ## Mantención

                - [x] Cambiar la boquilla de 0,4 mm
                - [ ] Lubricar los ejes Z
                - [ ] Recalibrar el sensor de primera capa

                > Si la impresión falla dos veces seguidas, **no insistas**: escribe en #hardware y alguien te ayuda.
                """#
            ),
            doc(
                "d-esp32", "ESP32: notas de consumo y deep sleep",
                about: "Mediciones de consumo y cuánto dura la batería sin sol.",
                by: "Camila Rojas",
                createdDaysAgo: 12, updatedHoursAgo: 3 * 24,
                markdown: #"""
                # ESP32: notas de consumo y deep sleep

                Mediciones de consumo para decidir cuánto dura la batería de la estación sin sol. Todas se hicieron con un multímetro en serie a **3,7 V**.

                ## Resultados

                | Modo | Consumo | Comentario |
                | --- | --- | --- |
                | Wi-Fi activo | 160 mA | Durante el envío de datos |
                | CPU sin Wi-Fi | 40 mA | Leyendo sensores |
                | Deep sleep | 0,15 mA | Con el regulador original |

                ## Configurar el deep sleep

                ```cpp
                #define MINUTOS 5

                void dormir() {
                  esp_sleep_enable_timer_wakeup(MINUTOS * 60ULL * 1000000ULL);
                  esp_deep_sleep_start();
                }
                ```

                ## Conclusiones

                - Con lecturas cada cinco minutos, la batería de 3.000 mAh dura **unos 6 días** sin sol.
                - El regulador `AMS1117` consume demasiado en reposo; conviene cambiarlo por un `HT7333`.
                - Más detalles en la [documentación de Espressif](https://docs.espressif.com/projects/esp-idf/).

                ### Próximas pruebas

                - [ ] Medir con el regulador nuevo
                - [ ] Probar el envío por LoRa en vez de Wi-Fi
                """#
            ),
        ]
        return ChannelData(documents: documents, board: Self.board())
    }

    func seedTaller() -> ChannelData {
        let workshop = meeting(
            "m-taller-smd", "Taller de soldadura SMD",
            start: at(3, 18, 30), minutes: 120, status: "scheduled",
            host: "Fernanda Lagos",
            goal: "Aprender a soldar componentes de montaje superficial con estación de aire caliente. Cupos para 8 personas.",
            mentions: "@Fernanda @Rodrigo @Camila",
            blocks: [
                block("ts-b1", "Seguridad y herramientas", 20, leader: "Fernanda Lagos",
                      intro: "Lentes, extractor de humo y cómo apoyar el cautín.",
                      points: [point("ts-p1a", "Uso de la estación de aire caliente", "Fernanda")]),
                block("ts-b2", "Práctica guiada", 60, leader: "Fernanda Lagos", participants: "Todas las personas inscritas",
                      points: [point("ts-p2a", "Resistencias 0805", "Fernanda"),
                               point("ts-p2b", "Circuito integrado SOIC", "Rodrigo")]),
                breakBlock("ts-b3", 10),
                block("ts-b4", "Revisión con lupa y cierre", 30, leader: "Rodrigo Saavedra"),
            ]
        )
        return ChannelData(meetings: [workshop], board: Self.board())
    }
}
#endif
