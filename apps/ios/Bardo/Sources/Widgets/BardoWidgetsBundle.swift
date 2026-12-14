import SwiftUI
import WidgetKit

/// Extensión de widgets de Bardo: las actividades en vivo de reuniones y
/// grabaciones, y el control «Grabar nota». Cada widget vive en su archivo.
@main
struct BardoWidgetsBundle: WidgetBundle {
    var body: some Widget {
        MeetingLiveActivityWidget()
        RecordingLiveActivityWidget()
        // «Grabar nota» en el Centro de control, la pantalla bloqueada y el botón de Acción.
        RecordingControlWidget()
    }
}
