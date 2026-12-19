import CoreImage
import CoreVideo
import CoreImage.CIFilterBuiltins
import UIKit
import Vision
import Engine

/// CoreImage/Vision implementation of `vision.image_manipulation@1`, plus the picker that
/// supplies a source image for the vision tools.
///
/// The operation vocabulary and the result shape mirror Android's `ImageManipulationEngine`, so
/// a card authored against one platform behaves the same on the other. Every operation renders
/// a real bitmap; nothing here reports a URI it did not write.
final class ImagePipelineHost: NSObject {
    static let shared = ImagePipelineHost()

    private let context = CIContext()

    static func install() {
        ImageManipulationTool.sink = { request in
            try await ImagePipelineHost.shared.process(request)
        }
        NativeToolsSuite.imageSourceSink = { allowCamera in
            await ImagePipelineHost.shared.pickImage(allowCamera: allowCamera)
        }
    }

    // MARK: - Pipeline

    func process(_ request: ImageManipulationRequest) async throws -> ImageManipulationResult {
        guard var image = CameraHost.loadImage(request.source) else {
            throw ImageManipulationError("Source is not a decodable image: \(request.source.prefix(80))")
        }

        var applied: [String] = []
        for step in request.steps {
            let op = (step["op"] ?? "process").lowercased()
            switch op {
            case "remove_background", "bg_remove":
                image = try removeBackground(image, color: step["background_color"])
                applied.append("remove_background")
            case "smooth", "blur":
                image = try blur(image, radius: Double(step["radius"] ?? "") ?? 8)
                applied.append("smooth")
            case "adjust_color", "color":
                image = try adjustColor(
                    image,
                    brightness: Double(step["brightness"] ?? "") ?? 0,
                    contrast: Double(step["contrast"] ?? "") ?? 1,
                    saturation: Double(step["saturation"] ?? "") ?? 1,
                    grayscale: (step["grayscale"] ?? "false") == "true"
                )
                applied.append("adjust_color")
            case "grayscale", "greyscale":
                image = try adjustColor(image, brightness: 0, contrast: 1, saturation: 1, grayscale: true)
                applied.append("grayscale")
            case "threshold", "binarize":
                image = try threshold(image, value: Double(step["threshold"] ?? "") ?? 128)
                applied.append("threshold")
            case "crop":
                image = try crop(
                    image,
                    x: Int(step["x"] ?? "") ?? 0,
                    y: Int(step["y"] ?? "") ?? 0,
                    width: Int(step["width"] ?? ""),
                    height: Int(step["height"] ?? ""),
                    relative: (step["relative"] ?? "false") == "true"
                )
                applied.append("crop")
            case "resize", "scale":
                image = try resize(image, width: Int(step["width"] ?? ""), height: Int(step["height"] ?? ""))
                applied.append("resize")
            case "rotate":
                image = try rotate(image, degrees: Double(step["degrees"] ?? step["angle"] ?? "") ?? 90)
                applied.append("rotate")
            case "flip", "mirror":
                image = try flip(image, axis: (step["axis"] ?? step["direction"] ?? "horizontal").lowercased())
                applied.append("flip")
            default:
                throw ImageManipulationError("Unsupported image operation '\(op)'")
            }
        }

        return try write(image, request: request, applied: applied)
    }

    private func write(_ image: UIImage, request: ImageManipulationRequest, applied: [String]) throws -> ImageManipulationResult {
        let media = try CameraHost.mediaDirectory(workspaceId: request.workspaceId)
        let imageId = "proc_" + UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(12)
        let isPNG = !request.outputFormat.contains("jpg") && !request.outputFormat.contains("jpeg")
        let mimeType = isPNG ? "image/png" : "image/jpeg"
        let file = media.appendingPathComponent("\(imageId).\(isPNG ? "png" : "jpg")")
        let quality = Double(max(10, min(100, request.quality))) / 100.0
        guard let data = isPNG ? image.pngData() : image.jpegData(compressionQuality: quality) else {
            throw ImageManipulationError("Could not encode the processed image")
        }
        try data.write(to: file)

        let pixelWidth = Int(image.size.width * image.scale)
        let pixelHeight = Int(image.size.height * image.scale)
        let base64 = request.encoding == "base64" || request.encoding == "data_url" || request.encoding == "both"
            ? data.base64EncodedString()
            : nil
        return ImageManipulationResult(
            uri: "file://" + file.path,
            imageId: String(imageId),
            width: pixelWidth,
            height: pixelHeight,
            sizeBytes: data.count,
            mimeType: mimeType,
            operationsApplied: applied,
            base64: base64
        )
    }

    // MARK: - Operations

    private func render(_ image: CIImage, scale: CGFloat = 1) throws -> UIImage {
        let extent = image.extent.isInfinite ? CGRect(x: 0, y: 0, width: 1024, height: 1024) : image.extent
        guard let cgImage = context.createCGImage(image, from: extent) else {
            throw ImageManipulationError("The image pipeline produced no bitmap")
        }
        return UIImage(cgImage: cgImage, scale: scale, orientation: .up)
    }

    private func blur(_ image: UIImage, radius: Double) throws -> UIImage {
        guard let input = CIImage(image: image) else { return image }
        let filter = CIFilter.gaussianBlur()
        filter.inputImage = input.clampedToExtent()
        filter.radius = Float(max(0, radius))
        guard let output = filter.outputImage?.cropped(to: input.extent) else { return image }
        return try render(output, scale: image.scale)
    }

    private func adjustColor(
        _ image: UIImage,
        brightness: Double,
        contrast: Double,
        saturation: Double,
        grayscale: Bool
    ) throws -> UIImage {
        guard let input = CIImage(image: image) else { return image }
        let controls = CIFilter.colorControls()
        controls.inputImage = input
        controls.brightness = Float(brightness)
        controls.contrast = Float(contrast)
        controls.saturation = grayscale ? 0 : Float(saturation)
        guard let output = controls.outputImage else { return image }
        return try render(output, scale: image.scale)
    }

    private func threshold(_ image: UIImage, value: Double) throws -> UIImage {
        guard let input = CIImage(image: image) else { return image }
        let filter = CIFilter(name: "CIColorThreshold", parameters: [
            kCIInputImageKey: input,
            "inputThreshold": max(0, min(1, value / 255.0))
        ])
        guard let output = filter?.outputImage else { return image }
        return try render(output, scale: image.scale)
    }

    private func crop(_ image: UIImage, x: Int, y: Int, width: Int?, height: Int?, relative: Bool) throws -> UIImage {
        let pixelWidth = CGFloat(image.size.width * image.scale)
        let pixelHeight = CGFloat(image.size.height * image.scale)
        var rect: CGRect
        if relative {
            rect = CGRect(
                x: pixelWidth * CGFloat(x) / 100.0,
                y: pixelHeight * CGFloat(y) / 100.0,
                width: pixelWidth * CGFloat(width ?? 100) / 100.0,
                height: pixelHeight * CGFloat(height ?? 100) / 100.0
            )
        } else {
            rect = CGRect(
                x: CGFloat(x),
                y: CGFloat(y),
                width: CGFloat(width ?? Int(pixelWidth)),
                height: CGFloat(height ?? Int(pixelHeight))
            )
        }
        rect = rect.intersection(CGRect(x: 0, y: 0, width: pixelWidth, height: pixelHeight))
        guard rect.width >= 1, rect.height >= 1, let cgImage = image.cgImage else {
            throw ImageManipulationError("Crop rectangle is outside the image")
        }
        guard let cropped = cgImage.cropping(to: rect) else {
            throw ImageManipulationError("Crop rectangle is outside the image")
        }
        return UIImage(cgImage: cropped, scale: image.scale, orientation: image.imageOrientation)
    }

    private func resize(_ image: UIImage, width: Int?, height: Int?) throws -> UIImage {
        let pixelWidth = image.size.width * image.scale
        let pixelHeight = image.size.height * image.scale
        guard width != nil || height != nil else { return image }
        let targetWidth = CGFloat(width ?? Int(pixelWidth))
        let targetHeight = CGFloat(height ?? Int(pixelHeight))
        guard targetWidth >= 1, targetHeight >= 1 else {
            throw ImageManipulationError("Resize needs a positive width or height")
        }
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: targetWidth, height: targetHeight), format: format)
        return renderer.image { _ in
            image.draw(in: CGRect(x: 0, y: 0, width: targetWidth, height: targetHeight))
        }
    }

    private func rotate(_ image: UIImage, degrees: Double) throws -> UIImage {
        let radians = CGFloat(degrees * Double.pi / 180.0)
        let pixelWidth = image.size.width * image.scale
        let pixelHeight = image.size.height * image.scale
        let rotatedBounds = CGRect(origin: .zero, size: CGSize(width: pixelWidth, height: pixelHeight))
            .applying(CGAffineTransform(rotationAngle: radians))
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(
            size: CGSize(width: abs(rotatedBounds.width), height: abs(rotatedBounds.height)),
            format: format
        )
        return renderer.image { context in
            let cgContext = context.cgContext
            cgContext.translateBy(x: abs(rotatedBounds.width) / 2, y: abs(rotatedBounds.height) / 2)
            cgContext.rotate(by: radians)
            image.draw(in: CGRect(
                x: -pixelWidth / 2,
                y: -pixelHeight / 2,
                width: pixelWidth,
                height: pixelHeight
            ))
        }
    }

    private func flip(_ image: UIImage, axis: String) throws -> UIImage {
        let pixelWidth = image.size.width * image.scale
        let pixelHeight = image.size.height * image.scale
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: pixelWidth, height: pixelHeight), format: format)
        return renderer.image { context in
            let cgContext = context.cgContext
            if axis.hasPrefix("v") || axis == "y" {
                cgContext.translateBy(x: 0, y: pixelHeight)
                cgContext.scaleBy(x: 1, y: -1)
            } else {
                cgContext.translateBy(x: pixelWidth, y: 0)
                cgContext.scaleBy(x: -1, y: 1)
            }
            image.draw(in: CGRect(x: 0, y: 0, width: pixelWidth, height: pixelHeight))
        }
    }

    /// Person segmentation through Vision, then a mask composite — the same approach as
    /// Android's `removeBackground`, with an optional solid background colour.
    private func removeBackground(_ image: UIImage, color: String?) throws -> UIImage {
        guard let cgImage = image.cgImage else { return image }
        let request = VNGeneratePersonSegmentationRequest()
        request.qualityLevel = .accurate
        request.outputPixelFormat = kCVPixelFormatType_OneComponent8
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        do {
            try handler.perform([request])
        } catch {
            throw ImageManipulationError("Background removal failed: \(error.localizedDescription)")
        }
        guard let observation = request.results?.first else {
            throw ImageManipulationError("No person was detected in the image")
        }

        let mask = CIImage(cvPixelBuffer: observation.pixelBuffer)
        let source = CIImage(cgImage: cgImage)
        let scaleX = source.extent.width / mask.extent.width
        let scaleY = source.extent.height / mask.extent.height
        let scaledMask = mask.transformed(by: CGAffineTransform(scaleX: scaleX, y: scaleY))

        let background = CIImage(color: backgroundCIColor(color)).cropped(to: source.extent)
        let blend = CIFilter(name: "CIBlendWithMask", parameters: [
            kCIInputImageKey: source,
            kCIInputBackgroundImageKey: background,
            kCIInputMaskImageKey: scaledMask
        ])
        guard let output = blend?.outputImage else { return image }
        return try render(output, scale: image.scale)
    }

    private func backgroundCIColor(_ hex: String?) -> CIColor {
        guard let hex, hex.hasPrefix("#"), hex.count == 7 else {
            return CIColor(red: 0, green: 0, blue: 0, alpha: 0)
        }
        let value = UInt32(hex.dropFirst(), radix: 16) ?? 0
        return CIColor(
            red: CGFloat((value >> 16) & 0xFF) / 255.0,
            green: CGFloat((value >> 8) & 0xFF) / 255.0,
            blue: CGFloat(value & 0xFF) / 255.0,
            alpha: 1
        )
    }

    // MARK: - Image source

    /// Camera or library, returned as a file reference the tools can decode.
    private func pickImage(allowCamera: Bool) async -> String? {
        await withCheckedContinuation { (continuation: CheckedContinuation<String?, Never>) in
            Task { @MainActor in
                let picker = UIImagePickerController()
                let cameraAvailable = allowCamera && UIImagePickerController.isSourceTypeAvailable(.camera)
                picker.sourceType = cameraAvailable ? .camera : .photoLibrary
                let delegate = ImagePickerDelegate { image in
                    guard let image, let path = try? ImagePipelineHost.writePickerImage(image) else {
                        continuation.resume(returning: nil)
                        return
                    }
                    continuation.resume(returning: path)
                }
                self.pickerDelegate = delegate
                picker.delegate = delegate
                UIApplication.shared.topViewController?.present(picker, animated: true)
            }
        }
    }

    private var pickerDelegate: ImagePickerDelegate?

    private static func writePickerImage(_ image: UIImage) throws -> String {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("picked_images", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let file = directory.appendingPathComponent("picked_\(UUID().uuidString.prefix(8)).jpg")
        guard let data = image.jpegData(compressionQuality: 0.9) else {
            throw ImageManipulationError("Could not encode the picked image")
        }
        try data.write(to: file)
        return "file://" + file.path
    }
}

/// Retained picker callback: `UIImagePickerController` holds its delegate weakly.
final class ImagePickerDelegate: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    private let completion: (UIImage?) -> Void

    init(completion: @escaping (UIImage?) -> Void) {
        self.completion = completion
    }

    func imagePickerController(
        _ picker: UIImagePickerController,
        didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
        let image = info[.originalImage] as? UIImage
        picker.dismiss(animated: true)
        completion(image)
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true)
        completion(nil)
    }
}
