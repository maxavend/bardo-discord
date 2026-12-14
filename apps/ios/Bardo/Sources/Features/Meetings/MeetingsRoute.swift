import SwiftUI

/// Pantallas de Reuniones a las que se puede navegar desde cualquier pestaña.
enum MeetingsRoute: Hashable {
    case meeting(String)
    case newMeeting

    @ViewBuilder
    var destination: some View {
        switch self {
        case .meeting(let id): MeetingDetailView(meetingID: id)
        case .newMeeting: NewMeetingView()
        }
    }
}

extension ChannelDestination {
    static func meeting(_ id: String) -> ChannelDestination { .meetings(.meeting(id)) }
    static var newMeeting: ChannelDestination { .meetings(.newMeeting) }
}
