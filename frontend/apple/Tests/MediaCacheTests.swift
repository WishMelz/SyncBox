import XCTest
@testable import SyncBoxCore

final class MediaCacheTests: XCTestCase {
    func testCostLimitEvictsAndIsolatesByServerAndToken() async throws {
        let cache = MediaCache(maxBytes: 10)
        final class Counter: @unchecked Sendable { var value = 0 }
        let fetches = Counter()

        let first = try await cache.getOrFetch(
            server: "https://a.example.com",
            token: "tok-1",
            path: "/messages/m1/image"
        ) {
            fetches.value += 1
            return Data([1, 2, 3, 4, 5, 6])
        }
        XCTAssertEqual(first.count, 6)
        XCTAssertEqual(fetches.value, 1)

        // Same server + token + path hits cache.
        _ = try await cache.getOrFetch(
            server: "https://a.example.com",
            token: "tok-1",
            path: "/messages/m1/image"
        ) {
            fetches.value += 1
            return Data([9])
        }
        XCTAssertEqual(fetches.value, 1)

        // Different token or server must not reuse cached entry.
        _ = try await cache.getOrFetch(
            server: "https://a.example.com",
            token: "tok-2",
            path: "/messages/m1/image"
        ) {
            fetches.value += 1
            return Data([1, 2])
        }
        XCTAssertEqual(fetches.value, 2)

        _ = try await cache.getOrFetch(
            server: "https://b.example.com",
            token: "tok-1",
            path: "/messages/m1/image"
        ) {
            fetches.value += 1
            return Data([3, 4])
        }
        XCTAssertEqual(fetches.value, 3)

        // Invalidate message evicts all server/token variants for that message.
        cache.invalidateMessage("m1")
        XCTAssertNil(cache.cachedData(server: "https://a.example.com", token: "tok-1", path: "/messages/m1/image"))
        XCTAssertNil(cache.cachedData(server: "https://b.example.com", token: "tok-1", path: "/messages/m1/image"))
    }

    func testDeduplicatesConcurrentFetchesAndClears() async throws {
        let cache = MediaCache()
        final class Counter: @unchecked Sendable { var value = 0 }
        let counter = Counter()

        async let a = cache.getOrFetch(server: "https://sync.example", token: "t", path: "/messages/m2/image") {
            counter.value += 1
            try await Task.sleep(for: .milliseconds(30))
            return Data([7, 8, 9])
        }
        async let b = cache.getOrFetch(server: "https://sync.example", token: "t", path: "/messages/m2/image") {
            counter.value += 1
            try await Task.sleep(for: .milliseconds(30))
            return Data([7, 8, 9])
        }

        let results = try await (a, b)
        XCTAssertEqual(results.0, Data([7, 8, 9]))
        XCTAssertEqual(results.1, Data([7, 8, 9]))
        XCTAssertEqual(counter.value, 1)

        cache.clear()
        XCTAssertNil(cache.cachedData(server: "https://sync.example", token: "t", path: "/messages/m2/image"))
    }

    private final class AsyncGate<T: Sendable>: @unchecked Sendable {
        private let lock = NSLock()
        private var continuation: CheckedContinuation<T, Error>?
        private var startedContinuation: CheckedContinuation<Void, Never>?
        private var started = false

        func wait() async throws -> T {
            try await withCheckedThrowingContinuation { cont in
                let notify: CheckedContinuation<Void, Never>? = lock.withLock {
                    continuation = cont
                    started = true
                    let pending = startedContinuation
                    startedContinuation = nil
                    return pending
                }
                notify?.resume()
            }
        }

        func waitUntilStarted() async {
            await withCheckedContinuation { cont in
                let alreadyStarted: Bool = lock.withLock {
                    if started { return true }
                    startedContinuation = cont
                    return false
                }
                if alreadyStarted { cont.resume() }
            }
        }

        func resume(returning value: T) {
            let cont = lock.withLock { () -> CheckedContinuation<T, Error>? in
                let pending = continuation
                continuation = nil
                return pending
            }
            cont?.resume(returning: value)
        }
    }

    func testClearPreventsInFlightFetchFromRepopulatingCache() async throws {
        let cache = MediaCache()
        let gate = AsyncGate<Data>()

        let fetchTask = Task {
            try await cache.getOrFetch(
                server: "https://sync.example",
                token: "tok-1",
                path: "/messages/m-race/image"
            ) {
                try await gate.wait()
            }
        }

        await gate.waitUntilStarted()
        cache.clear()
        gate.resume(returning: Data([1, 2, 3, 4]))

        let returned = try await fetchTask.value
        XCTAssertEqual(returned, Data([1, 2, 3, 4]))
        XCTAssertNil(cache.cachedData(server: "https://sync.example", token: "tok-1", path: "/messages/m-race/image"))
        XCTAssertEqual(cache.trackedKeyCount, 0)
    }

    func testInvalidatePathPreventsInFlightRepopulationWithoutAffectingOtherPaths() async throws {
        let cache = MediaCache()
        let gateM1 = AsyncGate<Data>()
        let gateM2 = AsyncGate<Data>()

        let task1 = Task {
            try await cache.getOrFetch(
                server: "https://sync.example",
                token: "tok-1",
                path: "/messages/m1/image"
            ) {
                try await gateM1.wait()
            }
        }
        let task2 = Task {
            try await cache.getOrFetch(
                server: "https://sync.example",
                token: "tok-1",
                path: "/messages/m2/image"
            ) {
                try await gateM2.wait()
            }
        }

        await gateM1.waitUntilStarted()
        await gateM2.waitUntilStarted()
        cache.invalidateMessage("m1")

        gateM1.resume(returning: Data([1, 1]))
        gateM2.resume(returning: Data([2, 2]))

        _ = try await task1.value
        _ = try await task2.value

        XCTAssertNil(cache.cachedData(server: "https://sync.example", token: "tok-1", path: "/messages/m1/image"))
        XCTAssertEqual(cache.cachedData(server: "https://sync.example", token: "tok-1", path: "/messages/m2/image"), Data([2, 2]))
        XCTAssertEqual(cache.trackedKeyCount, 1)
    }

    func testEvictionCleansUpTrackedKeys() async throws {
        let cache = MediaCache(maxBytes: 10)
        for index in 0..<12 {
            _ = try await cache.getOrFetch(
                server: "https://sync.example",
                token: "tok",
                path: "/messages/m\(index)/image"
            ) {
                Data(repeating: UInt8(index), count: 6)
            }
        }
        XCTAssertLessThanOrEqual(cache.trackedKeyCount, 2)
    }
}
