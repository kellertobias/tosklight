import Foundation
import CryptoKit

final class PinnedDesk: NSObject, URLSessionTaskDelegate {
    private let fingerprint: String

    init(_ fingerprint: String) { self.fingerprint = fingerprint.lowercased() }

    func session() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let trust = challenge.protectionSpace.serverTrust,
              let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
              let certificate = chain.first,
              SHA256.hash(data: SecCertificateCopyData(certificate) as Data)
                .map({ String(format: "%02x", $0) }).joined() == fingerprint else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        completionHandler(.useCredential, URLCredential(trust: trust))
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct Endpoint: Hashable {
    let address: String
    let port: Int

    func url(live: Bool) throws -> URL {
        guard localAddress(address), (1...65535).contains(port),
              let url = URL(string: "\(live ? "wss" : "https")://\(address):\(port)/api/v2/remote/\(live ? "live" : "pair")")
        else { throw ConnectionError.invalidCode }
        return url
    }
}

private struct PairRequest: Encodable {
    let request_id: UUID
    let invitation: String
    let name: String
}

private struct PairReply: Decodable {
    let token: String
    let desk_id: UUID
}

extension Invitation {
    func redeem(name: String, nearby: NearbyDesk?) async throws -> Desk {
        let session = PinnedDesk(fingerprint).session()
        defer { session.invalidateAndCancel() }
        let body = try JSONEncoder().encode(PairRequest(request_id: UUID(), invitation: invitation, name: name))
        var reachable = false
        // Every interface gets the same request ID, including when a reply was lost.
        let local = nearby?.id == desk_id ? nearby : nil
        let candidates = (local?.addresses ?? []) + addresses
        var attempted = Set<String>()
        for address in candidates where attempted.insert(address).inserted {
            try Task.checkCancellation()
            var request = URLRequest(url: try Endpoint(address: address, port: port).url(live: false))
            request.httpMethod = "POST"
            request.timeoutInterval = 3
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
            guard let (data, response) = try? await session.data(for: request) else { continue }
            reachable = true
            guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let reply = try? JSONDecoder().decode(PairReply.self, from: data),
                  !reply.token.isEmpty else { continue }
            guard reply.desk_id == desk_id else { throw ConnectionError.differentDesk }
            return Desk(id: desk_id, name: local?.name ?? address, address: address,
                        port: port, fingerprint: fingerprint, token: reply.token)
        }
        throw reachable ? ConnectionError.expired : ConnectionError.unavailable
    }
}
