import Foundation

enum MessagePresentation {
    struct Link { let range: NSRange; let url: URL }

    static func matches(_ text: String, query: String) -> [NSRange] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !needle.isEmpty else { return [] }
        let source = text as NSString
        var result: [NSRange] = []
        var cursor = 0
        while cursor < source.length {
            let range = source.range(of: needle, options: [.caseInsensitive, .literal], range: NSRange(location: cursor, length: source.length - cursor))
            guard range.location != NSNotFound else { break }
            result.append(range)
            cursor = NSMaxRange(range)
        }
        return result
    }

    private static let linkRegex: NSRegularExpression? = try? NSRegularExpression(
        pattern: "https?://[^\\s<>\"'　]+",
        options: .caseInsensitive
    )
    private static let trailingLinkPunctuation = CharacterSet(charactersIn: ".,!?;:，。！？；：、）】》」』")
    private static let isoDateLock = NSLock()
    private static let isoWithFractionalSeconds: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
    private static let isoWithoutFractionalSeconds: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()

    static func links(_ text: String) -> [Link] {
        guard let regex = linkRegex else { return [] }
        let source = text as NSString
        return regex.matches(in: text, range: NSRange(location: 0, length: source.length)).compactMap { match in
            var candidate = source.substring(with: match.range)
            candidate = candidate.trimmingCharacters(in: trailingLinkPunctuation)
            for (open, close) in [("(", ")"), ("[", "]")] {
                while candidate.hasSuffix(close) && candidate.components(separatedBy: close).count > candidate.components(separatedBy: open).count { candidate.removeLast() }
            }
            guard let url = URL(string: candidate), ["http", "https"].contains(url.scheme?.lowercased() ?? ""), url.host?.isEmpty == false else { return nil }
            return Link(range: NSRange(location: match.range.location, length: (candidate as NSString).length), url: url)
        }
    }

    static func date(_ value: String) -> Date? {
        isoDateLock.withLock {
            if let date = isoWithFractionalSeconds.date(from: value) { return date }
            return isoWithoutFractionalSeconds.date(from: value)
        }
    }

    static func startsDay(_ value: String, previous: String?) -> Bool {
        guard let previous, let current = date(value), let earlier = date(previous) else { return true }
        return !Calendar.current.isDate(current, inSameDayAs: earlier)
    }

    static func dayLabel(_ value: String) -> String {
        guard let date = date(value) else { return value }
        if Calendar.current.isDateInToday(date) { return "今天" }
        if Calendar.current.isDateInYesterday(date) { return "昨天" }
        return date.formatted(.dateTime.year().month().day())
    }
}
