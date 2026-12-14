import Foundation

/// Todo lo que se puede pedir dentro de un canal abierto. Es la suma de los
/// protocolos de cada módulo; cada uno vive en su archivo, con su implementación
/// real (`extension ChannelConnection`) al lado:
/// - Documentos: DocsAPI.swift (importaciones: DocsImportAPI.swift)
/// - Tareas: KanbanAPI.swift
/// - Reuniones: PlannerAPI.swift
/// - Contexto del canal y ajustes: ShellAPI.swift
///
/// La demo implementa cada protocolo en Core/Demo/Demo<Módulo>.swift.
protocol ChannelAPI: DocsAPI, DocsImportAPI, KanbanAPI, PlannerAPI, ShellAPI, MembersAPI {}

extension ChannelConnection: ChannelAPI {}
