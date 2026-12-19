import AVFoundation
import UIKit
import Vision
import Engine

/// AVFoundation bridge for the camera capabilities.
///
/// The engine's tools run without a view controller, so this host owns the session, the
/// preview and the delegates: `vision.capture_photo@1` writes a real JPEG into the tenant's
/// media folder, `tools://scan` decodes the first symbology the user points at, and
/// `tools://scan/ocr` reads text from throttled frames through `OcrFrameConsensus`. Nothing is
/// synthesised when a camera is missing — the sink returns nil and the tool reports it.
final class CameraHost: NSObject, @unchecked Sendable {
    static let shared = CameraHost()

    enum HostError: Error {
        case permissionDenied
        case noCamera
        case cancelled
        case configuration(String)
    }

    private let session = AVCaptureSession()
    private let photoOutput = AVCapturePhotoOutput()
    private let videoOutput = AVCaptureVideoDataOutput()
    private let sessionQueue = DispatchQueue(label: "io.apexkit.camera.session")
    private let analysisQueue = DispatchQueue(label: "io.apexkit.camera.analysis")

    private var preview: CameraPreviewController?
    private var currentInput: AVCaptureDeviceInput?
    private var facing: AVCaptureDevice.Position = .back
    private var mode: Mode = .idle

    private var photoCompletion: ((Result<UIImage, HostError>) -> Void)?
    private var scanCompletion: ((ScanResult?) -> Void)?
    private var textCompletion: ((OcrTextResult?) -> Void)?
    private var consensus: OcrFrameConsensus?
    private var lastAnalysisAt: CFTimeInterval = 0
    private var isConfigured = false

    private enum Mode {
        case idle
        case photo
        case scan
        case text
    }

    // MARK: - Installation

    /// Wires every camera-backed capability to this host. Called once at launch.
    static func install() {
        CameraTool.captureSink = { facing, workspaceId in
            await CameraHost.shared.capture(facing: facing, workspaceId: workspaceId)
        }
        CameraTool.torchSink = { enabled in CameraHost.shared.setTorch(enabled) }
        NativeToolsSuite.liveScanSink = { await CameraHost.shared.scan() }
        NativeToolsSuite.imageDecodeSink = { reference in await CameraHost.shared.decodeImage(reference) }
        NativeToolsSuite.textRecognitionSink = { reference, allowCamera, frames, similarity in
            await CameraHost.shared.recognizeText(
                reference: reference,
                allowCamera: allowCamera,
                frames: frames,
                similarity: similarity
            )
        }
    }

    // MARK: - Photo capture

    private func capture(facing lens: String, workspaceId: String) async -> [String: Any]? {
        guard await requestAccess() else { return nil }
        let image: UIImage? = await withCheckedContinuation { (continuation: CheckedContinuation<UIImage?, Never>) in
            Task { @MainActor in
                self.beginPhoto(lens: lens) { result in
                    switch result {
                    case let .success(image): continuation.resume(returning: image)
                    case .failure: continuation.resume(returning: nil)
                    }
                }
            }
        }
        guard let image else { return nil }
        return try? Self.write(image, workspaceId: workspaceId, facing: lens)
    }

    @MainActor
    private func beginPhoto(lens: String, completion: @escaping (Result<UIImage, HostError>) -> Void) {
        guard let controller = startPreview(lens: lens, mode: .photo, hint: "Take photo", showsShutter: true) else {
            completion(.failure(.noCamera))
            return
        }
        controller.onShutter = { [weak self] in
            guard let self else { return }
            self.photoCompletion = completion
            self.photoOutput.capturePhoto(with: AVCapturePhotoSettings(), delegate: self)
        }
        controller.onCancel = { [weak self] in
            self?.finishPhoto(.failure(.cancelled))
        }
    }

    private func finishPhoto(_ result: Result<UIImage, HostError>) {
        let completion = photoCompletion
        photoCompletion = nil
        stopPreview()
        completion?(result)
    }

    /// Writes the frame the way Android's `CameraTool` does and reports its real dimensions.
    private static func write(_ image: UIImage, workspaceId: String, facing: String) throws -> [String: Any] {
        let media = try mediaDirectory(workspaceId: workspaceId)
        let imageId = "img_" + UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(12)
        let file = media.appendingPathComponent("\(imageId).jpg")
        guard let data = image.jpegData(compressionQuality: 0.85) else {
            throw HostError.configuration("Could not encode the captured frame")
        }
        try data.write(to: file)
        return [
            "uri": "file://" + file.path,
            "image_id": String(imageId),
            "mime_type": "image/jpeg",
            "width": Int(image.size.width * image.scale),
            "height": Int(image.size.height * image.scale),
            "size_bytes": data.count,
            "facing": facing,
            "source": "camera",
            "timestamp": Int(Date().timeIntervalSince1970 * 1000)
        ]
    }

    static func mediaDirectory(workspaceId: String) throws -> URL {
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let directory = documents
            .appendingPathComponent("workspaces", isDirectory: true)
            .appendingPathComponent(workspaceId, isDirectory: true)
            .appendingPathComponent("media", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        return directory
    }

    // MARK: - Live scan

    private func scan() async -> ScanResult? {
        guard await requestAccess() else { return nil }
        return await withCheckedContinuation { (continuation: CheckedContinuation<ScanResult?, Never>) in
            Task { @MainActor in
                guard let controller = self.startPreview(lens: "back", mode: .scan, hint: "Point at a barcode or QR code") else {
                    continuation.resume(returning: nil)
                    return
                }
                self.scanCompletion = { result in continuation.resume(returning: result) }
                controller.onCancel = { [weak self] in self?.finishScan(nil) }
            }
        }
    }

    private func finishScan(_ result: ScanResult?) {
        let completion = scanCompletion
        scanCompletion = nil
        stopPreview()
        completion?(result)
    }

    // MARK: - Text recognition

    private func recognizeText(
        reference: String?,
        allowCamera: Bool,
        frames: Int,
        similarity: Double
    ) async -> OcrTextResult? {
        if let reference, let image = Self.loadImage(reference) {
            return Self.readText(image)
        }
        guard allowCamera else { return nil }
        guard await requestAccess() else { return nil }
        return await withCheckedContinuation { (continuation: CheckedContinuation<OcrTextResult?, Never>) in
            Task { @MainActor in
                guard let controller = self.startPreview(lens: "back", mode: .text, hint: "Hold the text steady") else {
                    continuation.resume(returning: nil)
                    return
                }
                self.consensus = OcrFrameConsensus(requiredMatches: max(2, frames), similarityThreshold: similarity)
                self.textCompletion = { result in continuation.resume(returning: result) }
                controller.onCancel = { [weak self] in self?.finishText(nil) }
            }
        }
    }

    private func finishText(_ result: OcrTextResult?) {
        let completion = textCompletion
        textCompletion = nil
        consensus = nil
        stopPreview()
        completion?(result)
    }

    // MARK: - Still-image decode

    private func decodeImage(_ reference: String) async -> ScanResult? {
        guard let image = Self.loadImage(reference) else { return nil }
        return Self.detectBarcode(in: image)
    }

    static func loadImage(_ reference: String) -> UIImage? {
        if reference.hasPrefix("data:") {
            guard let comma = reference.firstIndex(of: ",") else { return nil }
            let base64 = String(reference[reference.index(after: comma)...])
            guard let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) else { return nil }
            return UIImage(data: data)
        }
        if !reference.contains("/"), reference.count > 200,
           let data = Data(base64Encoded: reference, options: .ignoreUnknownCharacters) {
            return UIImage(data: data)
        }
        let path = reference.hasPrefix("file://") ? String(reference.dropFirst("file://".count)) : reference
        if let image = UIImage(contentsOfFile: path) { return image }
        if let url = URL(string: reference), url.isFileURL, let image = UIImage(contentsOfFile: url.path) {
            return image
        }
        return nil
    }

    static func detectBarcode(in image: UIImage) -> ScanResult? {
        guard let cgImage = image.cgImage else { return nil }
        let request = VNDetectBarcodesRequest()
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        try? handler.perform([request])
        guard let observation = request.results?.first,
              let payload = observation.payloadStringValue else { return nil }
        let format = canonicalSymbology(observation.symbology)
        return ScanResult(rawValue: payload, format: format, type: ScanFormat.typeOf(format))
    }

    static func readText(_ image: UIImage) -> OcrTextResult? {
        guard let cgImage = image.cgImage else { return nil }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        try? handler.perform([request])
        return textResult(from: request.results)
    }

    fileprivate static func textResult(from observations: [VNRecognizedTextObservation]?) -> OcrTextResult? {
        guard let observations, !observations.isEmpty else { return nil }
        let lines = observations.compactMap { $0.topCandidates(1).first }
        let text = lines.map(\.string).joined(separator: "\n")
        guard !text.isEmpty else { return nil }
        let confidence = lines.map { Double($0.confidence) }.reduce(0, +) / Double(lines.count)
        return OcrTextResult(text: text, confidence: confidence, blockCount: lines.count)
    }

    static func canonicalSymbology(_ symbology: VNBarcodeSymbology) -> String {
        switch symbology {
        case .qr: return "QR_CODE"
        case .aztec: return "AZTEC"
        case .pdf417: return "PDF_417"
        case .dataMatrix: return "DATA_MATRIX"
        case .ean13: return "EAN_13"
        case .ean8: return "EAN_8"
        case .upce: return "UPC_E"
        case .code128: return "CODE_128"
        case .code39: return "CODE_39"
        case .code93: return "CODE_93"
        case .itf14: return "ITF_14"
        case .codabar: return "CODABAR"
        case .gs1DataBar: return "GS1_DATABAR"
        case .gs1DataBarExpanded: return "GS1_DATABAR_EXPANDED"
        case .gs1DataBarLimited: return "GS1_DATABAR_LIMITED"
        case .microQR: return "MICRO_QR"
        case .microPDF417: return "MICRO_PDF_417"
        default: return ScanFormat.canonical(symbology.rawValue)
        }
    }

    // MARK: - Torch

    private func setTorch(_ enabled: Bool) -> Bool {
        guard let device = currentInput?.device, device.hasTorch else { return false }
        guard (try? device.lockForConfiguration()) != nil else { return false }
        defer { device.unlockForConfiguration() }
        guard device.isTorchModeSupported(enabled ? .on : .off) else { return false }
        device.torchMode = enabled ? .on : .off
        return true
    }

    // MARK: - Session and preview

    @MainActor
    private func startPreview(lens: String, mode: Mode, hint: String, showsShutter: Bool = false) -> CameraPreviewController? {
        self.mode = mode
        // Configuration and `startRunning` share the session queue: starting a session that is
        // being reconfigured is what makes AVFoundation raise.
        var configured = false
        sessionQueue.sync { configured = self.configure(facing: lens == "front" ? .front : .back) }
        guard configured else {
            self.mode = .idle
            return nil
        }
        let controller = CameraPreviewController(session: session, hint: hint, showsShutter: showsShutter)
        preview = controller
        let presenter = UIApplication.shared.topViewController
        presenter?.present(controller, animated: true)
        sessionQueue.async { [weak self] in
            guard let self, !self.session.isRunning else { return }
            self.session.startRunning()
        }
        return controller
    }

    private func stopPreview() {
        mode = .idle
        sessionQueue.async { [weak self] in
            guard let self, self.session.isRunning else { return }
            self.session.stopRunning()
        }
        let controller = preview
        preview = nil
        Task { @MainActor in
            if controller?.presentingViewController != nil {
                controller?.dismiss(animated: true)
            }
        }
    }

    private func configure(facing position: AVCaptureDevice.Position) -> Bool {
        if isConfigured, facing == position { return true }
        session.beginConfiguration()
        defer { session.commitConfiguration() }

        session.sessionPreset = .photo
        for input in session.inputs { session.removeInput(input) }
        for output in session.outputs { session.removeOutput(output) }

        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position)
            ?? AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device) else {
            return false
        }
        guard session.canAddInput(input) else { return false }
        session.addInput(input)
        currentInput = input
        facing = position

        if session.canAddOutput(videoOutput) {
            session.addOutput(videoOutput)
            videoOutput.alwaysDiscardsLateVideoFrames = true
            videoOutput.setSampleBufferDelegate(self, queue: analysisQueue)
        }
        if session.canAddOutput(photoOutput) {
            session.addOutput(photoOutput)
        }
        isConfigured = true
        return true
    }

    private func requestAccess() async -> Bool {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: return true
        case .notDetermined:
            return await withCheckedContinuation { continuation in
                AVCaptureDevice.requestAccess(for: .video) { granted in continuation.resume(returning: granted) }
            }
        default: return false
        }
    }
}

// MARK: - Frame analysis

extension CameraHost: AVCaptureVideoDataOutputSampleBufferDelegate {
    func captureOutput(
        _ output: AVCaptureOutput,
        didOutput sampleBuffer: CMSampleBuffer,
        from connection: AVCaptureConnection
    ) {
        guard mode == .scan || mode == .text else { return }
        let now = CACurrentMediaTime()
        // A frame every 300 ms is enough for both quorums and keeps Vision off the capture path.
        guard now - lastAnalysisAt > 0.3 else { return }
        lastAnalysisAt = now
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }

        if mode == .scan {
            let request = VNDetectBarcodesRequest()
            let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, options: [:])
            try? handler.perform([request])
            guard let observation = request.results?.first, let payload = observation.payloadStringValue else { return }
            let format = CameraHost.canonicalSymbology(observation.symbology)
            let result = ScanResult(rawValue: payload, format: format, type: ScanFormat.typeOf(format))
            Task { @MainActor in self.finishScan(result) }
            return
        }

        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .fast
        request.usesLanguageCorrection = false
        let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, options: [:])
        try? handler.perform([request])
        guard let read = CameraHost.textResult(from: request.results) else { return }
        guard let match = consensus?.push(read.text) else { return }
        let result = OcrTextResult(
            text: match.text,
            confidence: read.confidence * match.similarity,
            blockCount: read.blockCount
        )
        Task { @MainActor in self.finishText(result) }
    }
}

// MARK: - Photo delegate

extension CameraHost: AVCapturePhotoCaptureDelegate {
    func photoOutput(
        _ output: AVCapturePhotoOutput,
        didFinishProcessingPhoto photo: AVCapturePhoto,
        error: Error?
    ) {
        guard error == nil, let data = photo.fileDataRepresentation(), let image = UIImage(data: data) else {
            Task { @MainActor in self.finishPhoto(.failure(.configuration("The camera returned no frame"))) }
            return
        }
        Task { @MainActor in self.finishPhoto(.success(image)) }
    }
}

/// The viewfinder. A plain controller so the host owns presentation and dismissal.
final class CameraPreviewController: UIViewController {
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private let session: AVCaptureSession
    private let hint: String
    private let showsShutter: Bool
    var onCancel: (() -> Void)?
    var onShutter: (() -> Void)?

    init(session: AVCaptureSession, hint: String, showsShutter: Bool) {
        self.session = session
        self.hint = hint
        self.showsShutter = showsShutter
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspectFill
        layer.frame = view.bounds
        view.layer.addSublayer(layer)
        previewLayer = layer

        let label = UILabel()
        label.text = hint
        label.textColor = .white
        label.textAlignment = .center
        label.numberOfLines = 2
        label.translatesAutoresizingMaskIntoConstraints = false
        label.accessibilityIdentifier = "camera_hint"
        view.addSubview(label)

        let cancel = UIButton(type: .system)
        cancel.setTitle("Cancel", for: .normal)
        cancel.accessibilityIdentifier = "camera_cancel"
        cancel.addTarget(self, action: #selector(cancelTapped), for: .touchUpInside)
        cancel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(cancel)

        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            label.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
            label.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -96),
            cancel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            cancel.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 16)
        ])

        if showsShutter {
            let shutter = UIButton(type: .system)
            shutter.setTitle("Capture", for: .normal)
            shutter.accessibilityIdentifier = "camera_shutter"
            shutter.addTarget(self, action: #selector(shutterTapped), for: .touchUpInside)
            shutter.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(shutter)
            NSLayoutConstraint.activate([
                shutter.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                shutter.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -32)
            ])
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        previewLayer?.frame = view.bounds
    }

    @objc private func cancelTapped() { onCancel?() }
    @objc private func shutterTapped() { onShutter?() }
}

extension UIApplication {
    /// The controller a sink can present from, wherever the card left the stack.
    var topViewController: UIViewController? {
        let scene = connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
        var top = scene?.windows.first(where: \.isKeyWindow)?.rootViewController
        while let presented = top?.presentedViewController { top = presented }
        if let navigation = top as? UINavigationController { top = navigation.visibleViewController }
        return top
    }
}
