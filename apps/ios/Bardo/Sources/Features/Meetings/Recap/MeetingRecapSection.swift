import SwiftUI
import UIKit

/// Resumen de una reunión terminada (SessionRecapView.jsx): cuándo fue y
/// cuánto duró, las cifras, y lo que se hace después: copiar el resumen para
/// Discord, revisar los acuerdos, guardar el acta en Documentos y reabrir.
struct MeetingRecapSection: View {
    let runner: MeetingLiveController
    let meeting: Meeting
    let live: MeetingLiveState

    @Environment(ChannelSpace.self) private var space
    @Environment(ChannelRouter.self) private var router: ChannelRouter?
    @State private var reviewing = false
    @State private var savingMinutes = false
    @State private var editedMinutes: BardoDocument?
    @State private var savedMinutesID: String?
    @State private var copied = 0

    var body: some View {
        let recap = SessionAssistant.recap(meeting, live)
        let stats = MeetingRecapText.stats(recap)
        let pending = MeetingRecapText.pendingAgreementsCount(meeting, live: live)
        let agreements = recap.decisions.count

        Section {
            VStack(alignment: .leading, spacing: 6) {
                Label(recap.isInterrupted ? "Reunión interrumpida" : "Reunión terminada",
                      systemImage: recap.isInterrupted ? "pause.circle" : "checkmark.circle")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.tint)
                Text(MeetingRecapText.metaLine(meeting, recap: recap, timeLabel: timeLabel))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)

            Grid(alignment: .topLeading, horizontalSpacing: 16, verticalSpacing: 14) {
                ForEach(Array(stride(from: 0, to: stats.count, by: 2)), id: \.self) { index in
                    GridRow {
                        MeetingRecapStatView(stat: stats[index])
                        if index + 1 < stats.count {
                            MeetingRecapStatView(stat: stats[index + 1])
                        } else {
                            Color.clear.gridCellUnsizedAxes([.horizontal, .vertical])
                        }
                    }
                }
            }
            .padding(.vertical, 4)
        } header: {
            Text("Resumen")
        }

        Section {
            if recap.isInterrupted, runner.canControl {
                Button("Reanudar reunión", systemImage: "play.fill") { runner.resumeInterrupted() }
                    .buttonStyle(.glassProminent)
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
            }
            Button("Copiar resumen", systemImage: "doc.on.doc") { copySummary(recap) }
            ShareLink(item: MeetingRecapText.discordSummary(recap), subject: Text(MeetingRecapText.minutesTitle(meeting))) {
                Label("Compartir resumen", systemImage: "square.and.arrow.up")
            }
            if agreements > 0 {
                Button {
                    reviewing = true
                } label: {
                    Label(pending > 0 ? "Revisar acuerdos (\(pending) \(pending == 1 ? "pendiente" : "pendientes"))" : "Revisar acuerdos",
                          systemImage: "checklist")
                }
                .disabled(!runner.canControl)
            }
            Button {
                Task { await saveMinutes(.automatic) }
            } label: {
                if savingMinutes {
                    Label("Guardando acta…", systemImage: "doc.text")
                } else {
                    Label("Guardar acta en Documentos", systemImage: "doc.text")
                }
            }
            .disabled(savingMinutes)
            if let savedMinutesID, router != nil {
                Button("Abrir acta", systemImage: "arrow.up.forward.square") {
                    router?.navigate(to: .docs(.document(savedMinutesID)), in: .docs)
                }
            }
            if recap.isCompleted, runner.canControl, !(meeting.blocks ?? []).isEmpty {
                Button("Reabrir reunión", systemImage: "arrow.counterclockwise") { runner.reopen() }
            }
        } footer: {
            if recap.isCompleted {
                Text("Podrás reabrirla si terminó por error. El tiempo que estuvo cerrada no se cuenta.")
            }
        }
        .sensoryFeedback(.success, trigger: copied)
        .sheet(isPresented: $reviewing) {
            AgreementsTriageSheet(runner: runner, meeting: meeting, live: live)
        }
        .confirmationDialog(DocsMeetingSave.confirmationTitle(isAgenda: false),
                            isPresented: Binding(get: { editedMinutes != nil }, set: { if !$0 { editedMinutes = nil } }),
                            titleVisibility: .visible) {
            Button("Guardar como nueva versión") { Task { await saveMinutes(.copy) } }
            Button("Reemplazar", role: .destructive) { Task { await saveMinutes(.replace) } }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text(DocsMeetingSave.confirmationMessage(title: editedMinutes?.title, isAgenda: false))
        }
    }

    private var timeLabel: String? {
        guard meeting.startTime != nil else { return nil }
        return MeetingTime.timeLabel(meeting, spaceZone: space.timeZone.identifier,
                                     endTime: TimeEngine.plannedSchedule(meeting, live: live).plannedEnd)
    }

    private func copySummary(_ recap: SessionAssistant.Recap) {
        UIPasteboard.general.string = MeetingRecapText.discordSummary(recap)
        copied += 1
        runner.session.notify("Resumen copiado. Pégalo en el canal de Discord.")
    }

    /// Fecha de hoy (AAAA-MM-DD) en la zona de la reunión, para el acta sin fecha.
    private var today: String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = MeetingTime.zone(meeting.timeZone) ?? space.timeZone
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: .now)
    }

    private func saveMinutes(_ mode: DocsMeetingSave.Mode) async {
        editedMinutes = nil
        savingMinutes = true
        defer { savingMinutes = false }
        let id = MeetingRecapText.minutesDocumentID(meeting)
        do {
            let outcome = try await space.docs.saveMeetingDocument(
                id: id,
                title: MeetingRecapText.minutesTitle(meeting),
                description: MeetingRecapText.minutesDescription(meeting, today: today),
                markdown: PlannerMarkdown.minutes(meeting, live: live),
                isAgenda: false,
                mode: mode
            )
            switch outcome {
            case .needsConfirmation(let document):
                editedMinutes = document
            case .created(let document), .updated(let document), .copied(let document):
                savedMinutesID = document.id
                let message = DocsMeetingSave.doneMessage(outcome, isAgenda: false) ?? "Acta guardada en Documentos"
                if let router {
                    runner.session.notify(message, actionTitle: "Abrir", seconds: 6) {
                        router.navigate(to: .docs(.document(document.id)), in: .docs)
                    }
                } else {
                    runner.session.notify(message)
                }
            }
        } catch {
            let bardo = error.asBardoError
            switch PlannerSyncRules.status(of: error) {
            case 0: runner.session.notify("No se pudo guardar el acta. Revisa tu conexión e inténtalo de nuevo.")
            case 403: runner.session.notify("No tienes permiso para crear documentos en este canal.")
            case 429: runner.session.notify("Hiciste muchos cambios seguidos. Espera unos segundos e inténtalo de nuevo.")
            default: runner.session.notify(bardo.message.flatMap(SessionRunner.orNull) ?? "No se pudo guardar el acta. Inténtalo de nuevo.")
            }
        }
    }
}

/// Una cifra del resumen: el valor grande y su pista.
private struct MeetingRecapStatView: View {
    let stat: MeetingRecapText.Stat

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(stat.label)
                .font(.caption)
                .foregroundStyle(.secondary)
            Text(stat.value)
                .font(.bardoDisplay(.title2))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            if let hint = stat.hint {
                Text(hint)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}
