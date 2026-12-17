import Foundation

/// In-memory byte-bounded cache for decrypted image and attachment preview bytes.
/// Uses NSCache so the OS can also reclaim entries under memory pressure, and never writes to disk.
final class MediaCache: @unchecked Sendable {
    static let defaultMaxBytes = 50 * 1024 * 1024

    private final class CacheEntry: NSObject, @unchecked Sendable {
        let id = UUID()
        let key: String
        let data: Data

        init(key: String, data: Data) {
            self.key = key
            self.data = data
        }
    }

    private struct InFlightEntry {
        let id: UUID
        let task: Task<Data, Error>
    }

    private final class EvictionDelegate: NSObject, NSCacheDelegate, @unchecked Sendable {
        var onEvict: (@Sendable (String, UUID) -> Void)?
        func cache(_ cache: NSCache<AnyObject, AnyObject>, willEvictObject obj: Any) {
            guard let entry = obj as? CacheEntry else { return }
            onEvict?(entry.key, entry.id)
        }
    }

    let maxBytes: Int
    private let cache = NSCache<NSString, CacheEntry>()
    private let lock = NSLock()
    private var trackedEntries: [String: UUID] = [:]
    private var inFlight: [String: InFlightEntry] = [:]
    private var generation: UInt64 = 0
    private var clearGeneration: UInt64 = 0
    private var prefixInvalidations: [String: UInt64] = [:]
    private let evictDelegate = EvictionDelegate()

    init(maxBytes: Int = MediaCache.defaultMaxBytes) {
        self.maxBytes = maxBytes
        self.cache.totalCostLimit = maxBytes
        self.cache.delegate = self.evictDelegate
        self.evictDelegate.onEvict = { [weak self] key, id in
            self?.handleEviction(key: key, id: id)
        }
    }

    var trackedKeyCount: Int {
        lock.withLock { trackedEntries.count }
    }

    static func cacheKey(server: String, token: String?, path: String) -> String {
        "\(server)|\(token ?? "")|\(path)"
    }

    private static func keyPath(_ key: String) -> String {
        guard let idx = key.lastIndex(of: "|") else { return "" }
        return String(key[key.index(after: idx)...])
    }

    private func handleEviction(key: String, id: UUID) {
        lock.withLock {
            if trackedEntries[key] == id {
                trackedEntries.removeValue(forKey: key)
            }
        }
    }

    private func isStillValidLocked(path: String, startGeneration: UInt64) -> Bool {
        if clearGeneration > startGeneration {
            return false
        }
        for (prefix, invalidatedAt) in prefixInvalidations {
            if invalidatedAt > startGeneration && path.hasPrefix(prefix) {
                return false
            }
        }
        return true
    }

    func cachedData(server: String, token: String?, path: String) -> Data? {
        let key = Self.cacheKey(server: server, token: token, path: path)
        guard let entry = cache.object(forKey: key as NSString) else { return nil }
        let stillTracked = lock.withLock { trackedEntries[key] == entry.id }
        return stillTracked ? entry.data : nil
    }

    func getOrFetch(
        server: String,
        token: String?,
        path: String,
        fetch: @escaping @Sendable () async throws -> Data
    ) async throws -> Data {
        if let hit = cachedData(server: server, token: token, path: path) {
            return hit
        }

        let key = Self.cacheKey(server: server, token: token, path: path)
        let entry: InFlightEntry = lock.withLock {
            if let existing = inFlight[key] {
                return existing
            }
            let entryID = UUID()
            let startGeneration = generation
            let created = Task<Data, Error> { [self] in
                do {
                    let data = try await fetch()
                    let cacheEntry: CacheEntry? = self.lock.withLock {
                        let wasOwner = self.inFlight[key]?.id == entryID
                        if wasOwner {
                            self.inFlight.removeValue(forKey: key)
                            if self.inFlight.isEmpty {
                                self.prefixInvalidations.removeAll()
                            }
                        }
                        guard wasOwner,
                              self.isStillValidLocked(path: path, startGeneration: startGeneration),
                              data.count <= self.maxBytes else {
                            return nil
                        }
                        let createdEntry = CacheEntry(key: key, data: data)
                        self.trackedEntries[key] = createdEntry.id
                        return createdEntry
                    }
                    if let cacheEntry {
                        self.cache.setObject(cacheEntry, forKey: key as NSString, cost: data.count)
                        let stillCurrent = self.lock.withLock { self.trackedEntries[key] == cacheEntry.id }
                        if !stillCurrent, self.cache.object(forKey: key as NSString)?.id == cacheEntry.id {
                            self.cache.removeObject(forKey: key as NSString)
                        }
                    }
                    return data
                } catch {
                    self.lock.withLock {
                        if self.inFlight[key]?.id == entryID {
                            self.inFlight.removeValue(forKey: key)
                            if self.inFlight.isEmpty {
                                self.prefixInvalidations.removeAll()
                            }
                        }
                    }
                    throw error
                }
            }
            let createdInFlight = InFlightEntry(id: entryID, task: created)
            inFlight[key] = createdInFlight
            return createdInFlight
        }

        return try await entry.task.value
    }

    func invalidateMessage(_ messageID: String) {
        invalidatePath("/messages/\(messageID)")
    }

    func invalidatePath(_ pathPrefix: String) {
        let (entriesToRemove, tasksToCancel): ([(String, UUID)], [Task<Data, Error>]) = lock.withLock {
            generation &+= 1
            if !inFlight.isEmpty {
                prefixInvalidations[pathPrefix] = generation
            }
            var removedEntries: [(String, UUID)] = []
            for (key, id) in trackedEntries where Self.keyPath(key).hasPrefix(pathPrefix) {
                removedEntries.append((key, id))
            }
            for (key, _) in removedEntries {
                trackedEntries.removeValue(forKey: key)
            }
            var cancelledTasks: [Task<Data, Error>] = []
            let matchingInFlightKeys = inFlight.keys.filter { Self.keyPath($0).hasPrefix(pathPrefix) }
            for key in matchingInFlightKeys {
                if let removed = inFlight.removeValue(forKey: key) {
                    cancelledTasks.append(removed.task)
                }
            }
            if inFlight.isEmpty {
                prefixInvalidations.removeAll()
            }
            return (removedEntries, cancelledTasks)
        }
        for (key, id) in entriesToRemove {
            let nsKey = key as NSString
            if cache.object(forKey: nsKey)?.id == id {
                cache.removeObject(forKey: nsKey)
            }
        }
        for task in tasksToCancel {
            task.cancel()
        }
    }

    func clear() {
        let tasksToCancel: [Task<Data, Error>] = lock.withLock {
            generation &+= 1
            clearGeneration = generation
            prefixInvalidations.removeAll()
            trackedEntries.removeAll()
            let active = Array(inFlight.values.map(\.task))
            inFlight.removeAll()
            return active
        }
        cache.removeAllObjects()
        for task in tasksToCancel {
            task.cancel()
        }
    }
}
