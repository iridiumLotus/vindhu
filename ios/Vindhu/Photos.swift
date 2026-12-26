import Foundation
import ImageIO
import Observation
import UIKit

/// Longest side of a sent photo, and of its thumbnail, in pixels.
private let photoMaxPx = 1600
private let thumbMaxPx = 480

enum PhotoError: FriendlyError {
    case unreadable

    var errorDescription: String? { "Couldn't open that photo. Try another one." }
}

/// Turns a picked image into a photo to send: upright, at most `photoMaxPx` on its longest side,
/// re-encoded as JPEG. Re-encoding drops all metadata, so the photo carries no location, camera or
/// date. A small thumbnail goes with it so chats show photos quickly.
func preparePhoto(_ data: Data) async throws -> PreparedPhoto {
    try await Task.detached(priority: .userInitiated) {
        guard let full = downscaled(data, maxPx: photoMaxPx), let thumb = downscaled(data, maxPx: thumbMaxPx),
              let fullJpeg = jpeg(full, quality: 0.82), let thumbJpeg = jpeg(thumb, quality: 0.7)
        else { throw PhotoError.unreadable }
        return PreparedPhoto(
            jpeg: fullJpeg, width: full.width, height: full.height,
            thumb: thumbJpeg, thumbWidth: thumb.width, thumbHeight: thumb.height
        )
    }.value
}

/// A received photo, decoded at most `displayMaxPx` on its longest side: a photo from a modified
/// app could be huge, and decoding it whole could run the phone out of memory.
func displayImage(_ data: Data) -> UIImage? {
    // A small file can hold a picture so large that opening it stops the app.
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
          let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let width = info[kCGImagePropertyPixelWidth] as? Int, let height = info[kCGImagePropertyPixelHeight] as? Int,
          width > 0, height > 0, max(width, height) <= displayMaxSide, width <= displayMaxPixels / height,
          let image = downscaled(data, maxPx: displayMaxPx) else { return nil }
    return UIImage(cgImage: image)
}

private let displayMaxPx = 2048
/// A received photo with more pixels than this, or a longer side, isn't opened. Vindhu sends at most 1600 by 1600.
private let displayMaxPixels = 16_000_000
private let displayMaxSide = 8192

/// Opens received photos one at a time: several large ones at once could need too much memory.
actor PhotoOpener {
    static let shared = PhotoOpener()
    func open(_ data: Data) -> UIImage? { displayImage(data) }
}

/// Decodes straight to the target size (never the whole camera image), turned upright.
private func downscaled(_ data: Data, maxPx: Int) -> CGImage? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceThumbnailMaxPixelSize: maxPx,
    ]
    return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
}

/// JPEG has no transparency: the image is drawn on white first, so transparent parts don't turn black.
private func jpeg(_ image: CGImage, quality: CGFloat) -> Data? {
    let size = CGSize(width: image.width, height: image.height)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let flat = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
        UIColor.white.setFill()
        ctx.fill(CGRect(origin: .zero, size: size))
        UIImage(cgImage: image).draw(in: CGRect(origin: .zero, size: size))
    }
    return flat.jpegData(compressionQuality: quality)
}

/// Decrypted photos kept in memory while the app runs (never written to storage), so scrolling
/// back doesn't fetch and decrypt them again. NSCache is safe to use from any thread.
enum PhotoMemory {
    private static let cache: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.totalCostLimit = 64 * 1024 * 1024
        return c
    }()

    static func get(_ key: String) -> UIImage? { cache.object(forKey: key as NSString) }

    static func set(_ key: String, _ image: UIImage) {
        let cost = Int(image.size.width * image.size.height * image.scale * image.scale * 4)
        cache.setObject(image, forKey: key as NSString, cost: cost)
    }

    /// Which photos each message had (a modified app can change one), also once its chat is closed: a message
    /// that was taken back doesn't say.
    @MainActor private static var byMessage: [String: Set<ChatPhoto>] = [:]
    static func key(_ match: Match, _ m: ChatMessage) -> String { "\(match.id) \(m.isOwn) \(m.timestamp.timeIntervalSince1970)" }

    @MainActor static func seen(_ photo: ChatPhoto, _ m: ChatMessage, in match: Match) { byMessage[key(match, m), default: []].insert(photo) }

    /// The photos `m` had, now forgotten.
    @MainActor static func takenBack(_ m: ChatMessage, in match: Match) -> Set<ChatPhoto> {
        let photos = byMessage.removeValue(forKey: key(match, m)) ?? []
        for photo in photos { forget(photo) }
        return photos
    }

    @MainActor static func forget(_ photo: ChatPhoto) {
        for key in [photo.source, photo.thumbnail].compactMap({ $0 }) {
            cache.removeObject(forKey: key as NSString)
        }
        ShownPhotos.shared.forget(photo)
    }

    /// On sign-out, account deletion and account switch: no decrypted photo outlives the session.
    @MainActor static func clear() {
        cache.removeAllObjects()
        byMessage = [:]
        ShownPhotos.shared.clear()
    }
}

/// Photos from the other person that were tapped to be seen, while the app runs, each with its message:
/// the same photo in another message is covered again. Until then each one is covered; see `CoveredPhoto`.
@MainActor
@Observable
final class ShownPhotos {
    static let shared = ShownPhotos()
    private var shown: [ChatPhoto: Set<String>] = [:]

    func contains(_ photo: ChatPhoto, _ m: ChatMessage, in match: Match) -> Bool {
        shown[photo]?.contains(PhotoMemory.key(match, m)) == true
    }
    func show(_ photo: ChatPhoto, _ m: ChatMessage, in match: Match) { shown[photo, default: []].insert(PhotoMemory.key(match, m)) }
    func forget(_ photo: ChatPhoto) { shown[photo] = nil }
    func clear() { shown = [:] }
}
