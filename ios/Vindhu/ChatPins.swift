import Foundation

/// The chat account and room a match had the first time its chat was opened on this phone.
struct ChatPin: Codable, Equatable {
    var userId: String
    var roomId: String
}

/// What this phone remembers about its chats. Neither ever changes for a match, so a match that
/// suddenly points somewhere else is the server passing off another account as them. The SDK can't
/// notice that by itself: it remembers security keys per chat account, and a new account has none.
struct ChatPins: Codable {
    var owner: String
    var chats: [String: ChatPin] = [:]

    /// `roomId` is nil while the match has no room yet.
    func allow(_ match: Match, roomId: String?) -> Bool {
        guard Self.isTheirAccount(match, me: owner) else { return false }
        guard let pin = chats[match.id] else { return true }
        return pin.userId == match.matrixUserId && (roomId == nil || pin.roomId == roomId)
    }

    /// The first account and room stay.
    mutating func remember(_ match: Match, roomId: String) {
        if chats[match.id] == nil { chats[match.id] = ChatPin(userId: match.matrixUserId, roomId: roomId) }
    }

    /// Chat accounts are named after the profile they belong to, on the same server as `me`. Never my own: that would look checked.
    static func isTheirAccount(_ match: Match, me: String) -> Bool {
        guard match.matrixUserId != me, let colon = me.firstIndex(of: ":") else { return false }
        let name = match.profile.id.replacingOccurrences(of: "-", with: "").lowercased()
        return match.matrixUserId == "@u_\(name)\(me[colon...])"
    }

    private static let itemName = "chat_pins"

    static func saved() -> ChatPins? {
        guard let text = Keychain.get(itemName) else { return nil }
        return try? JSONDecoder().decode(ChatPins.self, from: Data(text.utf8))
    }

    static func save(_ pins: ChatPins?) {
        Keychain.set(itemName, pins.flatMap { try? JSONEncoder().encode($0) }.flatMap { String(data: $0, encoding: .utf8) })
    }
}
