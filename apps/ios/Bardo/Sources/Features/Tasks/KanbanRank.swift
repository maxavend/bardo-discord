import Foundation

/// Orden fraccional de las tarjetas: claves en base 62 que se comparan como
/// texto (igual que ORDER BY en SQLite). Copia exacta de kanban-shared.js: el
/// servidor usa el mismo código, así la posición optimista no salta al llegar
/// la respuesta. Insertar entre dos tarjetas nunca reescribe las demás.
enum KanbanRank {
    static let digits: [Character] = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")
    static let maxLength = 48

    enum Failure: Error, Equatable {
        case invalid(String)
        case outOfOrder(String, String)
    }

    private static func index(of character: Character?) -> Int {
        guard let character else { return -1 }
        return digits.firstIndex(of: character) ?? -1
    }

    /// Clave válida: no vacía, sin '0' al final y solo con dígitos base 62.
    static func isValid(_ rank: String?) -> Bool {
        guard let rank, !rank.isEmpty, !rank.hasSuffix("0") else { return false }
        return rank.allSatisfy { digits.contains($0) }
    }

    /// Compara como JavaScript (`<` entre strings): por unidades UTF-16.
    static func less(_ a: String, _ b: String) -> Bool {
        a.utf16.lexicographicallyPrecedes(b.utf16)
    }

    /// Clave estrictamente entre `a` y `b` (nil = sin límite por ese lado).
    static func between(_ a: String?, _ b: String?) throws -> String {
        if let a, !isValid(a) { throw Failure.invalid(a) }
        if let b, !isValid(b) { throw Failure.invalid(b) }
        if let a, let b, !less(a, b) { throw Failure.outOfOrder(a, b) }
        return midpoint(Array(a ?? ""), b.map(Array.init))
    }

    private static func midpoint(_ a: [Character], _ b: [Character]?) -> String {
        if let b {
            var n = 0
            // (a[n] || '0') === b[n]
            while n < b.count, (n < a.count ? a[n] : "0") == b[n] { n += 1 }
            if n > 0 {
                return String(b.prefix(n)) + midpoint(Array(a.dropFirst(n)), Array(b.dropFirst(n)))
            }
        }
        let digitA = a.isEmpty ? 0 : index(of: a.first)
        let digitB = b.map { index(of: $0.first) } ?? digits.count
        if digitB - digitA > 1 {
            // Math.round((digitA + digitB) / 2) con suma no negativa: redondea .5 hacia arriba.
            return String(digits[(digitA + digitB + 1) / 2])
        }
        if let b, b.count > 1 { return String(b.prefix(1)) }
        return String(digits[digitA]) + midpoint(Array(a.dropFirst()), nil)
    }

    /// `n` claves cortas y equiespaciadas, para reordenar una columna completa.
    static func rebalanced(_ n: Int) -> [String] {
        guard n > 0 else { return [] }
        let base = digits.count
        var width = 1
        func power(_ w: Int) -> Int { (0..<w).reduce(1) { value, _ in value * base } }
        while power(width) < (n + 1) * 2 { width += 1 }
        let space = power(width)
        return (1...n).map { i in
            var value = (i * space) / (n + 1)
            var encoded = ""
            for _ in 0..<width {
                encoded = String(digits[value % base]) + encoded
                value /= base
            }
            // El sufijo evita claves terminadas en '0' (inválidas para midpoint).
            return encoded + "V"
        }
    }
}

/// Orden de las tarjetas: rank y luego id, como compareCards de la web.
enum KanbanOrder {
    static func precedes(_ a: KanbanCard, _ b: KanbanCard) -> Bool {
        let ra = a.rank ?? "", rb = b.rank ?? ""
        if ra != rb { return KanbanRank.less(ra, rb) }
        return KanbanRank.less(a.id, b.id)
    }
}
