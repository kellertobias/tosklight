import SwiftUI
@preconcurrency import AVFoundation
import PhotosUI
import CoreImage

struct ControlDownload: View {
    var body: some View {
        if let url = URL(string: "https://tosklight.de/downloads/") {
            Link(destination: url) {
                HStack {
                    Image(systemName: "desktopcomputer")
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Download ToskLight Control").font(.callout.weight(.semibold))
                        Text("tosklight.de/downloads/").font(.caption).foregroundStyle(Color.soft)
                    }
                    Spacer()
                    Image(systemName: "arrow.up.right")
                }.frame(minHeight: 44)
            }
        }
    }
}

struct PairView: View {
    let openTools: (AddressTool) -> Void
    @EnvironmentObject private var remote: Remote
    @State private var scan = false
    @State private var photo: PhotosPickerItem?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Spacer()
                    ZStack {
                        ForEach([58, 89, 120], id: \.self) { size in
                            Circle().stroke(Color.signal.opacity(Double(240 - size) / 480))
                                .frame(width: CGFloat(size), height: CGFloat(size))
                        }
                        Image(systemName: "dot.radiowaves.left.and.right")
                            .font(.system(size: 33, weight: .medium)).foregroundStyle(Color.signal)
                        Circle().fill(Color.signal).frame(width: 8, height: 8).offset(x: 35, y: -27)
                        Circle().fill(Color.running).frame(width: 6, height: 6).offset(x: -49, y: 35)
                    }.background(RadialGradient(colors: [Color.signal.opacity(0.13), .clear],
                                                center: .center, startRadius: 0, endRadius: 65))
                    Spacer()
                }.accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 9) {
                    Text("Connect to a desk").font(.title.bold())
                    Text("Join the desk’s Wi-Fi. In ToskLight Control, open **Show → Connect Remote** and choose **Pair Remote**.")
                        .font(.callout).foregroundStyle(Color.soft).fixedSize(horizontal: false, vertical: true)
                }
                VStack(alignment: .leading, spacing: 9) {
                    Caption("Phone name on the desk")
                    TextField("iPhone", text: $remote.name)
                        .padding(14).background(Color.panel, in: RoundedRectangle(cornerRadius: 10))
                        .submitLabel(.done).onChange(of: remote.name) { _, value in
                            remote.name = String(value.prefix(32))
                        }
                    Button {
                        scan = true
                    } label: {
                        Label(remote.pairing ? "Pairing…" : "Scan pairing code", systemImage: "qrcode.viewfinder")
                            .padding(.vertical, 12)
                    }.buttonStyle(DeskButton(fill: .signal, ink: .black))
                    PhotosPicker(selection: $photo, matching: .images) {
                        Label("Choose QR image", systemImage: "photo").font(.callout.weight(.medium))
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                }.disabled(remote.pairing)
                ControlDownload()
                Divider()
                VStack(alignment: .leading, spacing: 9) {
                    Caption("Offline tools")
                    HStack {
                        Button { openTools(.patch) } label: { Label("Patch", systemImage: "list.bullet") }
                            .buttonStyle(DeskButton())
                        Button { openTools(.calculator) } label: { Label("DIP calculator", systemImage: "switch.2") }
                            .buttonStyle(DeskButton())
                    }.lineLimit(1).minimumScaleFactor(0.7)
                }
                VStack(alignment: .leading, spacing: 12) {
                    Caption("Nearby desks")
                    if remote.nearby.isEmpty {
                        HStack(spacing: 10) {
                            ProgressView().controlSize(.small)
                            Text("Searching the local network…").font(.callout).foregroundStyle(Color.soft)
                        }
                    }
                    ForEach(remote.nearby) { peer in
                        HStack {
                            Image(systemName: "desktopcomputer").foregroundStyle(Color.signal)
                            VStack(alignment: .leading) {
                                Text(peer.name).fontWeight(.semibold)
                                if let show = peer.show { Text(show).font(.caption).foregroundStyle(Color.soft) }
                            }
                            Spacer()
                            Button("Scan") { scan = true }.frame(minWidth: 52, minHeight: 44)
                        }.padding(.horizontal, 12).padding(.vertical, 4)
                            .background(Color.panel, in: RoundedRectangle(cornerRadius: 10))
                    }
                }
            }.padding(.horizontal, 22).padding(.vertical, 24)
        }
        .scrollDismissesKeyboard(.immediately)
        .onChange(of: photo) { _, selection in
            guard let selection else { return }
            Task {
                defer { photo = nil }
                guard let data = try? await selection.loadTransferable(type: Data.self),
                      let image = CIImage(data: data),
                      let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil,
                                                options: [CIDetectorAccuracy: CIDetectorAccuracyHigh]),
                      let code = (detector.features(in: image).first as? CIQRCodeFeature)?.messageString else {
                    remote.problem = "No pairing code found in that image."
                    return
                }
                remote.pair(code)
            }
        }
        .sheet(isPresented: $scan) {
            ZStack(alignment: .bottom) {
                Scanner { result in
                    scan = false
                    switch result {
                    case .success(let text): remote.pair(text)
                    case .failure(let error): remote.problem = error.localizedDescription
                    }
                }.ignoresSafeArea()
                VStack(spacing: 14) {
                    Text("Scan the code shown in Control").font(.headline)
                    Button("Cancel") { scan = false }.buttonStyle(DeskButton())
                }.padding().background(.ultraThinMaterial)
            }
        }
    }
}

private struct Scanner: UIViewControllerRepresentable {
    let finish: (Result<String, Error>) -> Void
    func makeUIViewController(context: Context) -> Camera {
        let camera = Camera()
        camera.finish = finish
        return camera
    }
    func updateUIViewController(_ controller: Camera, context: Context) {}
}

private final class Camera: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    var finish: ((Result<String, Error>) -> Void)?
    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "ToskLightRemote.Scan")
    private lazy var preview = AVCaptureVideoPreviewLayer(session: session)

    override func viewDidLoad() {
        super.viewDidLoad()
        preview.videoGravity = .resizeAspectFill
        view.layer.addSublayer(preview)
        Task { [weak self] in
            let allowed = await AVCaptureDevice.requestAccess(for: .video)
            guard let self, self.finish != nil else { return }
            let output = AVCaptureMetadataOutput()
            guard allowed, let device = AVCaptureDevice.default(for: .video),
                  let input = try? AVCaptureDeviceInput(device: device),
                  session.canAddInput(input), session.canAddOutput(output) else {
                finish?(.failure(NSError(domain: "Camera", code: 1, userInfo: [
                    NSLocalizedDescriptionKey: "Allow camera access in Settings or choose a QR image."
                ])))
                return
            }
            session.addInput(input)
            session.addOutput(output)
            output.setMetadataObjectsDelegate(self, queue: .main)
            output.metadataObjectTypes = [.qr]
            queue.async { [session] in session.startRunning() }
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview.frame = view.bounds
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        finish = nil
        queue.async { [session] in session.stopRunning() }
    }

    nonisolated func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject],
                                    from connection: AVCaptureConnection) {
        guard let text = (objects.first as? AVMetadataMachineReadableCodeObject)?.stringValue else { return }
        Task { @MainActor in
            finish?(.success(text))
            finish = nil
        }
    }
}
