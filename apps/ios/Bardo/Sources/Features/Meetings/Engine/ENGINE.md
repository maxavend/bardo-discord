# Motores de Reuniones

Ports en Swift, como tipos de valor sin estado (`nonisolated enum`), de la lógica
pura de la web. Ante una duda manda la web: estos archivos la siguen línea a línea.

| Swift | Web |
| --- | --- |
| `MeetingTime.swift` (`PlannerClock`, `MeetingTime`) | `src/meeting-time.js`, `describeTimeZone` de `settings-client.js` |
| `TimeEngine.swift` | `activity-app/src/planner/time-engine.js` |
| `SessionRunner.swift` | `activity-app/src/planner/session-runner.js` |
| `SessionAssistant.swift` (+ `SessionTransitionGuard`) | `session-assistant-engine.js`, `session-transition-guard.js` |
| `PlannerCopy.swift` | `copy-tokens.js` |
| `AgendaEdits.swift` (+ `PlannerIDs`) | `agenda-edits.js` y los ids de `PlannerModule.jsx` |
| `PlannerMarkdown.swift` | anuncio, agenda y acta de `PlannerModule.jsx`, `minutes-doc.js` |
| `PlannerSyncRules.swift` | `planner-sync.js` (payload, equivalencia, conciliación, espera creciente) |

Reglas del port:

- Semántica de JavaScript donde importa: `x || null` es `SessionRunner.orNull`,
  `Math.round` es `PlannerClock.jsRound`, los instantes son milisegundos `Double`
  y los ISO salen con `.000Z` como `toISOString()`.
- Los modelos (`Core/Models/Planner.swift`) guardan el JSON crudo y lo devuelven
  completo: los campos que esta app no conoce viajan intactos.
- Fecha y hora de una reunión son de pared en su zona (`timeZone`); el instante
  (`scheduledAt`) se resuelve con `MeetingTime.resolve`, que detecta la hora que
  no existe (cambio de hora hacia adelante) y la que se repite (hacia atrás).
- El estado (guardado, sondeo, deshacer) vive en `Sync/PlannerSyncEngine.swift`
  y `MeetingSession.swift`; estos motores no hacen red ni tienen efectos.

Pruebas: `Tests/PlannerEngineTests.swift` y `Tests/PlannerSyncTests.swift`, con
valores esperados calculados con los módulos de la web en Node.
