import Foundation

/// Estado de algo que se pide al servidor.
enum LoadState<Value> {
    case loading
    case loaded(Value)
    case failed(BardoError)

    var value: Value? {
        if case .loaded(let value) = self { return value }
        return nil
    }

    /// Aplica el resultado de una carga: un error al actualizar no borra lo que
    /// ya se veía; solo se muestra si no había nada.
    func merging(_ result: Result<Value, BardoError>) -> LoadState<Value> {
        switch result {
        case .success(let value): .loaded(value)
        case .failure(let error): value.map { .loaded($0) } ?? .failed(error)
        }
    }
}

extension Result where Failure == BardoError {
    /// Ejecuta `work` y guarda su resultado o su error (como BardoError).
    static func capture(_ work: () async throws -> Success) async -> Result<Success, BardoError> {
        do {
            return .success(try await work())
        } catch {
            return .failure(error.asBardoError)
        }
    }
}
