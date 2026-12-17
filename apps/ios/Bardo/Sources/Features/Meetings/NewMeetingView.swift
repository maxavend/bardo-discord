import SwiftUI

/// «Nueva reunión» desde otra pestaña: crea la reunión al tiro (como la web,
/// queda guardada aunque se cierre) y la abre en edición.
struct NewMeetingView: View {
    @Environment(ChannelSpace.self) private var space
    @Environment(MeetingsStore.self) private var planner
    @Environment(SessionStore.self) private var session
    @State private var createdID: String?

    var body: some View {
        Group {
            if let createdID {
                MeetingDetailView(meetingID: createdID, startEditing: true)
            } else {
                // Se crea en el mismo instante: sin un indicador que parpadee.
                Color.clear
            }
        }
        .onAppear {
            guard createdID == nil else { return }
            createdID = planner.createMeeting(host: session.user?.displayName ?? "", timeZone: space.timeZone).id
        }
    }
}
