import SwiftUI

@main
struct SyncBoxApp: App {
    @State private var connection = ConnectionModel(platform: PlatformInfo.platform, deviceName: PlatformInfo.name)
    #if os(macOS)
    @NSApplicationDelegateAdaptor(MacDesktopController.self) private var desktop
    #endif

    init() {
        Task.detached(priority: .utility) {
            PendingFile.cleanupStaleDraftFiles()
        }
    }

    var body: some Scene {
        #if os(macOS)
        Window("SyncBox", id: "main") {
            MacMainSceneContent(connection: connection, desktop: desktop)
        }
        .defaultSize(width: 960, height: 640)
        .windowResizability(.contentMinSize)
        #else
        WindowGroup {
            ContentView(connection: connection).tint(ChatStyle.blue)
        }
        #endif
    }
}

#if os(macOS)
private struct MacMainSceneContent: View {
    let connection: ConnectionModel
    let desktop: MacDesktopController
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        ContentView(connection: connection)
            .tint(ChatStyle.blue)
            .frame(minWidth: 760, minHeight: 540)
            .background(MacMainWindowRegistration())
            .task {
                desktop.configure(connection) {
                    openWindow(id: "main")
                }
            }
    }
}
#endif

enum PlatformInfo {
    static var platform: String {
        #if os(macOS)
        "macos"
        #else
        UIDevice.current.userInterfaceIdiom == .pad ? "ipados" : "ios"
        #endif
    }
    static var name: String {
        #if os(macOS)
        Host.current().localizedName ?? "我的 Mac"
        #else
        UIDevice.current.name
        #endif
    }
}
