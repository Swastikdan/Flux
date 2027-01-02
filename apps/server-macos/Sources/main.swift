// Flux Server for Mac: a menu bar app that runs the bundled `flux-server`
// binary as a child process, or reuses one already listening on the port.
//
// `scripts/package-server-macos.ts` compiles this single file with `swiftc`
// into `Flux Server.app` (an `LSUIElement` agent with no Dock icon).

import AppKit
import Darwin
import Foundation
import ServiceManagement

/// Owns the status item, the server process and its health checks.
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem!
    private let menu = NSMenu()
    private var serverProcess: Process?
    private var serverInput: Pipe?
    private var port: Int = {
        if let raw = ProcessInfo.processInfo.environment["FLUX_SERVER_PORT"],
           let value = Int(raw), (1...65534).contains(value) {
            return value
        }
        return 8765
    }()
    private var running = false
    private var starting = false
    /// A server was already listening, so this app neither started nor stops it.
    private var usingExisting = false
    private var healthTimer: Timer?
    /// When a starting server is given up on.
    private var healthDeadline = Date.distantPast
    private var lastError: String?

    private var baseURL: URL {
        URL(string: "http://127.0.0.1:\(port)")!
    }

    /// `FLUX_DATA_DIR`, else `~/Library/Application Support/Flux`.
    private var dataDir: URL {
        envURL(
            "FLUX_DATA_DIR",
            fallback: FileManager.default
                .urls(for: .applicationSupportDirectory, in: .userDomainMask)
                .first!
                .appendingPathComponent("Flux")
        )
    }

    /// `FLUX_LOG_DIR`, else `~/Library/Logs/Flux`.
    private var logDir: URL {
        envURL(
            "FLUX_LOG_DIR",
            fallback: FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent("Library/Logs/Flux")
        )
    }

    private func envURL(_ key: String, fallback: URL) -> URL {
        if let value = ProcessInfo.processInfo.environment[key], !value.isEmpty {
            return URL(fileURLWithPath: value)
        }
        return fallback
    }

    /// The folder holding `flux-server` and `ffmpeg`: `FLUX_SERVER_RESOURCES`,
    /// the app bundle, then `dist/server` for development.
    private var serverResources: URL? {
        if let value = ProcessInfo.processInfo.environment["FLUX_SERVER_RESOURCES"], !value.isEmpty {
            return URL(fileURLWithPath: value)
        }
        if let resources = Bundle.main.resourceURL {
            let bundled = resources.appendingPathComponent("server")
            if FileManager.default.isExecutableFile(atPath: bundled.appendingPathComponent("flux-server").path) {
                return bundled
            }
        }
        let cwd = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        let development = cwd.appendingPathComponent("dist/server")
        if FileManager.default.isExecutableFile(atPath: development.appendingPathComponent("flux-server").path) {
            return development
        }
        return nil
    }

    /// Appends a line to `server-app.log` in the log directory.
    private func debugLog(_ message: String) {
        let directory = logDir
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let url = directory.appendingPathComponent("server-app.log")
        let line = "\(Date()) \(message)\n"
        guard let data = line.data(using: .utf8) else { return }
        if FileManager.default.fileExists(atPath: url.path),
           let handle = try? FileHandle(forWritingTo: url) {
            handle.seekToEndOfFile()
            handle.write(data)
            try? handle.close()
        } else {
            try? data.write(to: url)
        }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = statusItem.button {
            if let iconURL = Bundle.main.url(forResource: "status-icon", withExtension: "png"),
               let image = NSImage(contentsOf: iconURL) {
                image.size = NSSize(width: 18, height: 18)
                image.isTemplate = true
                button.image = image
            } else {
                button.image = NSImage(
                    systemSymbolName: "rectangle.on.rectangle",
                    accessibilityDescription: "Flux Server"
                )
            }
            button.toolTip = "Flux Server"
        }
        statusItem.menu = menu
        debugLog("launch variant resources=\(Bundle.main.resourceURL?.path ?? "nil")")
        rebuildMenu()
        checkExistingServer()
    }

    func applicationWillTerminate(_ notification: Notification) {
        stopServer()
    }

    /// Reuses a Flux Server already on the port, else starts the bundled one.
    private func checkExistingServer() {
        probe(port: port) { [weak self] ready in
            guard let self else { return }
            self.debugLog("probe \(self.port) ready=\(ready)")
            if ready {
                self.usingExisting = true
                self.running = true
                self.starting = false
                self.rebuildMenu()
                return
            }
            self.startServer()
        }
    }

    /// Launches the bundled server on the first free port pair at or above
    /// `port` (the server also uses `port + 1`), then waits for health.
    private func startServer() {
        guard !running, !starting, serverProcess == nil else { return }
        guard let serverDir = serverResources else {
            fail("The bundled Flux Server is missing.")
            return
        }
        let binary = serverDir.appendingPathComponent("flux-server")
        debugLog("server binary=\(binary.path) executable=\(FileManager.default.isExecutableFile(atPath: binary.path))")
        guard FileManager.default.isExecutableFile(atPath: binary.path) else {
            fail("The bundled Flux Server is missing.")
            return
        }
        let preferred = max(1, min(port, 65534));
        let upper = min(preferred + 30, 65534);
        debugLog("preferred port=\(preferred) available=\(portAvailable(preferred))")
        guard let chosen = (preferred...upper).first(where: {
            portAvailable($0) && portAvailable($0 + 1)
        }) else {
            fail("No free port pair between \(preferred) and \(upper + 1).")
            return
        }

        try? FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: logDir, withIntermediateDirectories: true)

        let process = Process()
        process.executableURL = binary
        var environment = ProcessInfo.processInfo.environment
        environment["PORT"] = "\(chosen)"
        environment["FLUX_DATA_DIR"] = dataDir.path
        environment["FLUX_LOG_DIR"] = logDir.path
        environment["FLUX_FFMPEG"] = serverDir.appendingPathComponent("ffmpeg").path
        environment["FLUX_RESOURCES_DIR"] = serverDir.path
        environment["FLUX_DESKTOP"] = "1"
        process.environment = environment

        let input = Pipe()
        process.standardInput = input
        let childLogURL = logDir.appendingPathComponent("server-child.log")
        if !FileManager.default.fileExists(atPath: childLogURL.path) {
            FileManager.default.createFile(atPath: childLogURL.path, contents: nil)
        }
        if let logHandle = try? FileHandle(forWritingTo: childLogURL) {
            logHandle.seekToEndOfFile()
            process.standardOutput = logHandle
            process.standardError = logHandle
        } else {
            process.standardOutput = FileHandle.nullDevice
            process.standardError = FileHandle.nullDevice
        }
        process.terminationHandler = { [weak self] finished in
            DispatchQueue.main.async {
                guard let self, self.serverProcess === finished else { return }
                self.healthTimer?.invalidate()
                self.healthTimer = nil
                self.serverProcess = nil
                self.serverInput = nil
                self.running = false
                self.starting = false
                self.usingExisting = false
                self.rebuildMenu()
            }
        }

        do {
            try process.run()
        } catch {
            debugLog("run failed: \(error.localizedDescription)")
            fail("Flux Server could not start: \(error.localizedDescription)")
            return
        }

        port = chosen
        serverProcess = process
        serverInput = input
        running = false
        starting = true
        usingExisting = false
        lastError = nil
        rebuildMenu()
        healthDeadline = Date().addingTimeInterval(20)
        startHealthTimer()
    }

    /// Stops a server this app started: closes its stdin, sends SIGTERM, and escalates to SIGKILL if needed.
    private func stopServer() {
        healthTimer?.invalidate()
        healthTimer = nil
        if usingExisting {
            running = false
            starting = false
            usingExisting = false
            rebuildMenu()
            return
        }
        serverInput?.fileHandleForWriting.closeFile()
        serverInput = nil
        let owned = serverProcess
        serverProcess = nil
        running = false
        starting = false
        if let owned, owned.isRunning {
            owned.terminationHandler = nil
            owned.terminate()
            let pid = owned.processIdentifier
            DispatchQueue.global(qos: .utility).async {
                let deadline = Date().addingTimeInterval(3.0)
                while owned.isRunning && Date() < deadline {
                    Thread.sleep(forTimeInterval: 0.1)
                }
                if owned.isRunning {
                    kill(pid, SIGKILL)
                }
            }
        }
        rebuildMenu()
    }

    /// Polls the server twice a second until it answers or `healthDeadline` passes.
    private func startHealthTimer() {
        healthTimer?.invalidate()
        var probing = false
        healthTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] timer in
            guard let self else {
                timer.invalidate()
                return
            }
            if self.running {
                timer.invalidate()
                return
            }
            if Date() > self.healthDeadline {
                timer.invalidate()
                self.fail("Flux Server did not become ready.")
                self.stopServer()
                return
            }
            guard !probing else { return }
            probing = true
            self.probe(port: self.port) { [weak self, weak timer] ready in
                probing = false
                guard let self, let timer, self.healthTimer === timer, self.starting, ready else { return }
                self.running = true
                self.starting = false
                self.healthTimer?.invalidate()
                self.healthTimer = nil
                self.rebuildMenu()
            }
        }
    }

    /// Whether a Flux Server answers `/api/server/status` on `port`.
    private func probe(port: Int, completion: @escaping (Bool) -> Void) {
        guard let url = URL(string: "http://127.0.0.1:\(port)/api/server/status") else {
            completion(false)
            return
        }
        var request = URLRequest(url: url)
        request.timeoutInterval = 0.8
        request.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: request) { data, response, error in
            var ready = false
            if let http = response as? HTTPURLResponse,
               http.statusCode == 200,
               let data,
               let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               object["serverId"] is String {
                ready = true
            }
            DispatchQueue.main.async { completion(ready) }
        }.resume()
    }

    /// Whether `port` can be bound on the loopback interface.
    private func portAvailable(_ port: Int) -> Bool {
        guard let port16 = UInt16(exactly: port), port16 > 0 else { return false }
        let descriptor = socket(AF_INET, SOCK_STREAM, 0)
        guard descriptor >= 0 else { return false }
        defer { close(descriptor) }
        var reuse: Int32 = 1
        setsockopt(descriptor, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = in_port_t(port16.bigEndian)
        address.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
        let result = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.bind(descriptor, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        return result == 0
    }

    private func fail(_ message: String) {
        debugLog("fail: \(message)")
        lastError = message
        running = false
        starting = false
        rebuildMenu()
    }

    private var statusTitle: String {
        if starting { return "Starting Flux Server…" }
        if running {
            return usingExisting
                ? "Using Flux Server · port \(port)"
                : "Flux Server · \(baseURL.absoluteString)"
        }
        if let lastError { return "Flux Server · \(lastError)" }
        return "Flux Server · Stopped"
    }

    private var loginEnabled: Bool {
        if #available(macOS 13.0, *) {
            return SMAppService.mainApp.status == .enabled
        }
        return false
    }

    /// Redraws the status menu and tooltip from the current state.
    private func rebuildMenu() {
        statusItem?.button?.toolTip = statusTitle
        menu.removeAllItems()
        menu.autoenablesItems = false
        let status = NSMenuItem(title: statusTitle, action: nil, keyEquivalent: "")
        status.isEnabled = false
        menu.addItem(status)
        menu.addItem(.separator())

        for (title, action, key) in [
            ("Open Library", #selector(openLibrary), "o"),
            ("Open Server Setup", #selector(openSetup), ""),
            ("Copy Server Address", #selector(copyAddress), ""),
        ] {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            item.target = self
            item.isEnabled = running
            menu.addItem(item)
        }
        menu.addItem(.separator())

        if !usingExisting {
            let toggle = NSMenuItem(
                title: running || starting ? "Stop Server" : "Start Server",
                action: #selector(toggleServer),
                keyEquivalent: ""
            )
            toggle.target = self
            toggle.isEnabled = !starting
            menu.addItem(toggle)
        }

        let login = NSMenuItem(title: "Start at Login", action: #selector(toggleLogin), keyEquivalent: "")
        login.target = self
        login.state = loginEnabled ? .on : .off
        menu.addItem(login)
        menu.addItem(.separator())

        let quit = NSMenuItem(title: "Quit Flux Server", action: #selector(quit), keyEquivalent: "q")
        quit.target = self
        menu.addItem(quit)
    }

    @objc private func openLibrary() {
        NSWorkspace.shared.open(baseURL)
    }

    @objc private func openSetup() {
        NSWorkspace.shared.open(baseURL.appendingPathComponent("setup"))
    }

    @objc private func copyAddress() {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(baseURL.absoluteString, forType: .string)
    }

    @objc private func toggleServer() {
        if running || starting {
            stopServer()
        } else {
            startServer()
        }
    }

    @objc private func toggleLogin() {
        guard #available(macOS 13.0, *) else {
            lastError = "Start at Login requires macOS 13 or later."
            rebuildMenu()
            return
        }
        do {
            if SMAppService.mainApp.status == .enabled {
                try SMAppService.mainApp.unregister()
            } else {
                try SMAppService.mainApp.register()
            }
            lastError = nil
        } catch {
            lastError = "Could not update Start at Login: \(error.localizedDescription)"
        }
        rebuildMenu()
    }

    @objc private func quit() {
        stopServer()
        NSApp.terminate(nil)
    }
}

let application = NSApplication.shared
let delegate = AppDelegate()
application.delegate = delegate
application.run()
