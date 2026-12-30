import Foundation

struct APIError: Error {
    var status: Int
    var code: String
    /// Sent with sign-in limits: seconds until trying again works. Missing when someone keeps retrying.
    var retryAfter: Int? = nil
}

/// Thin async client for the Vindhu API.
final class APIClient: @unchecked Sendable {
    let baseURL: URL
    private let token: () -> String?
    private let session: URLSession
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()
    /// Called on any 401 to a request that carried a token (so never for sign-in itself). Set once at launch.
    var onUnauthorized: (() -> Void)?

    init(baseURL: URL, token: @escaping () -> String?) {
        self.baseURL = baseURL
        self.token = token
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 30
        session = URLSession(configuration: config)
    }

    private struct Empty: Codable {}
    private struct ErrorBody: Decodable { var error: String?; var retryAfter: Int? }

    @discardableResult
    private func raw(_ method: String, _ path: String, body: Data? = nil, token given: String?? = nil) async throws -> Data {
        var req = URLRequest(url: URL(string: path, relativeTo: baseURL)!)
        req.httpMethod = method
        let t = given ?? token()
        if let t { req.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization") }
        if let body {
            req.httpBody = body
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        } else if method == "POST" || method == "PUT" {
            req.httpBody = Data("{}".utf8)
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await session.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            // Only the sign-in that was refused ends, not a newer one that took its place meanwhile.
            if status == 401 && t != nil && t == token() { onUnauthorized?() }
            let body = try? decoder.decode(ErrorBody.self, from: data)
            throw APIError(status: status, code: body?.error ?? "http_\(status)", retryAfter: body?.retryAfter)
        }
        return data
    }

    private func get<T: Decodable>(_ path: String) async throws -> T {
        try decoder.decode(T.self, from: try await raw("GET", path))
    }

    private func send<B: Encodable, T: Decodable>(_ method: String, _ path: String, _ body: B) async throws -> T {
        try decoder.decode(T.self, from: try await raw(method, path, body: try encoder.encode(body)))
    }

    private func post<T: Decodable>(_ path: String) async throws -> T {
        try decoder.decode(T.self, from: try await raw("POST", path))
    }

    // MARK: Endpoints

    struct CodeRequested: Decodable { var sent: Bool; var devCode: String? }
    struct CodeVerified: Decodable { var token: String; var userId: String; var hasProfile: Bool }
    private struct ProfilesResponse: Decodable { var profiles: [Profile] }
    private struct BlockedResponse: Decodable { var blocked: [BlockedPerson] }
    private struct InterestsResponse: Decodable { var interests: [Interest] }
    private struct MatchesResponse: Decodable { var matches: [Match] }
    private struct RoomResponse: Decodable { var roomId: String? }
    struct Evidence: Encodable { var sender: String; var body: String; var timestamp: Int64; var edited: Bool? }
    private struct FeedbackBody: Encodable { var message: String; var email: String?; var platform = "ios"; var appVersion: String; var device: String; var system: String }
    private struct ReportBody: Encodable { var userId: String; var reason: String; var details: String; var evidence: [Evidence]? }

    /// Emails a 6-digit sign-in code. Testers get it back as `devCode`.
    func requestEmailCode(email: String) async throws -> CodeRequested {
        try await send("POST", "/v1/auth/email/request", ["email": email])
    }

    func verifyEmailCode(email: String, code: String) async throws -> CodeVerified {
        try await send("POST", "/v1/auth/email/verify", ["email": email, "code": code])
    }

    func me() async throws -> Me { try await get("/v1/me") }
    func saveProfile(_ input: ProfileInput) async throws -> Profile { try await send("PUT", "/v1/me/profile", input) }
    func setPaused(_ paused: Bool) async throws { try await raw("PUT", "/v1/me/break", body: try encoder.encode(["paused": paused])) }
    func idCheck() async throws -> IdCheck { try await get("/v1/me/id-check") }
    private struct StartIdCheck: Encodable { var agreed = true; var fullName: String }
    func startIdCheck(fullName: String) async throws -> IdCheck { try await send("POST", "/v1/me/id-check", StartIdCheck(fullName: fullName)) }
    func setCheckedOnly(_ on: Bool) async throws { try await raw("PUT", "/v1/me/checked-only", body: try encoder.encode(["on": on])) }
    func acceptTerms() async throws { try await raw("POST", "/v1/me/terms") }
    func deleteAccount() async throws { try await raw("DELETE", "/v1/me") }
    /// `token` is the sign-in they're for.
    func notificationsOn(address: String, token: String) async throws {
        try await raw("PUT", "/v1/me/notifications", body: try encoder.encode(["platform": "ios", "address": address]), token: .some(token))
    }

    /// Works after signing out too.
    func notificationsOff(address: String) async throws {
        try await raw("POST", "/v1/notifications/off", body: try encoder.encode(["platform": "ios", "address": address]))
    }

    /// One-time chat credentials. `reset` moves chats to this phone and needs a fresh sign-in.
    /// `token` is the sign-in that started the setup, which may no longer be the current one.
    func matrixCredentials(reset: Bool = false, token: String?) async throws -> MatrixCredentials {
        let body = try encoder.encode(["reset": reset])
        return try decoder.decode(MatrixCredentials.self, from: try await raw("POST", "/v1/me/matrix-credentials", body: body, token: .some(token)))
    }

    /// Tells the API this phone has replaced the one-time password, so it stops issuing credentials.
    func matrixClaimed(token: String?) async throws { try await raw("POST", "/v1/me/matrix-claimed", token: .some(token)) }

    /// One page of people. Pass the previous page's `nextCursor` to get the next one.
    func discover(_ f: DiscoverFilter, cursor: String? = nil) async throws -> DiscoverPage {
        var c = URLComponents()
        c.queryItems = [URLQueryItem(name: "minAge", value: "\(f.minAge)"), URLQueryItem(name: "maxAge", value: "\(f.maxAge)")]
        if let a = f.atoll { c.queryItems?.append(URLQueryItem(name: "atoll", value: a)) }
        if !f.maritalStatus.isEmpty {
            c.queryItems?.append(URLQueryItem(name: "maritalStatus", value: f.maritalStatus.sorted().joined(separator: ",")))
        }
        if !f.lookingFor.isEmpty {
            c.queryItems?.append(URLQueryItem(name: "lookingFor", value: f.lookingFor.sorted().joined(separator: ",")))
        }
        var query = c.percentEncodedQuery ?? ""
        // Encoded by hand: URLComponents leaves "+" as is, which servers read as a space.
        if let cursor, let encoded = cursor.addingPercentEncoding(withAllowedCharacters: Self.unreserved) {
            query += "&cursor=\(encoded)"
        }
        return try await get("/v1/discover?\(query)")
    }

    private static let unreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

    func sendInterest(_ id: String, question: String?) async throws -> InterestResult {
        try await send("POST", "/v1/interests/\(id)", question.map { ["question": $0] } ?? [:])
    }
    func interests(_ box: InterestBox) async throws -> [Interest] {
        let r: InterestsResponse = try await get("/v1/interests?box=\(box.rawValue)")
        return r.interests
    }
    func accept(_ id: String) async throws -> InterestResult { try await post("/v1/interests/\(id)/accept") }
    func decline(_ id: String) async throws { try await raw("POST", "/v1/interests/\(id)/decline") }
    func undoDecline(_ id: String) async throws { try await raw("DELETE", "/v1/interests/\(id)/decline") }
    func withdrawInterest(_ id: String) async throws { try await raw("DELETE", "/v1/interests/\(id)") }
    func setFavorite(_ id: String, _ on: Bool) async throws { try await raw(on ? "PUT" : "DELETE", "/v1/favorites/\(id)") }
    func favorites() async throws -> [Profile] {
        let r: ProfilesResponse = try await get("/v1/favorites")
        return r.profiles
    }
    func matches() async throws -> [Match] {
        let r: MatchesResponse = try await get("/v1/matches")
        return r.matches
    }
    func setMatchRoom(_ matchId: String, roomId: String) async throws -> String? {
        let r: RoomResponse = try await send("PUT", "/v1/matches/\(matchId)/room", ["roomId": roomId])
        return r.roomId
    }
    func unmatch(_ matchId: String) async throws { try await raw("DELETE", "/v1/matches/\(matchId)") }
    /// Lets the match see my hidden name (theirs shows once they share too).
    func shareName(_ matchId: String) async throws { try await raw("POST", "/v1/matches/\(matchId)/share-name") }
    func block(_ userId: String) async throws { try await raw("POST", "/v1/blocks/\(userId)") }
    /// People I've blocked.
    func blocked() async throws -> [BlockedPerson] {
        let r: BlockedResponse = try await get("/v1/blocks")
        return r.blocked
    }
    func unblock(_ userId: String) async throws { try await raw("DELETE", "/v1/blocks/\(userId)") }
    /// "Not for me": leaves them out of Discover for a while.
    func setHidden(_ userId: String, _ on: Bool) async throws { try await raw(on ? "POST" : "DELETE", "/v1/hides/\(userId)") }
    func report(_ userId: String, reason: ReportReason, details: String, evidence: [Evidence]?) async throws {
        try await raw("POST", "/v1/reports", body: try encoder.encode(ReportBody(userId: userId, reason: reason.rawValue, details: details, evidence: evidence)))
    }

    func sendFeedback(_ message: String, email: String?) async throws {
        let info = Bundle.main.infoDictionary
        let version = "\(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?"))"
        let v = ProcessInfo.processInfo.operatingSystemVersion
        let system = "iOS \(v.majorVersion).\(v.minorVersion).\(v.patchVersion)"
        try await raw("POST", "/v1/feedback", body: try encoder.encode(
            FeedbackBody(message: message, email: email, appVersion: version, device: Self.phoneModel, system: system)))
    }

    /// Apple's name for this model, like "iPhone17,1".
    private static var phoneModel: String {
        var info = utsname()
        uname(&info)
        return withUnsafeBytes(of: &info.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    }
}
