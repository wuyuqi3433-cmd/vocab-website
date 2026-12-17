import Foundation
import Vision

struct OCRLine: Codable {
  let text: String
  let confidence: Float
}

struct OCRResponse: Codable {
  let ok: Bool
  let lines: [OCRLine]?
  let error: String?
}

func recognizeFile(at imagePath: String) -> OCRResponse {
  let imageURL = URL(fileURLWithPath: imagePath)
  guard FileManager.default.fileExists(atPath: imagePath) else {
    return OCRResponse(ok: false, lines: nil, error: "file not found: \(imagePath)")
  }

  var recognizedLines: [OCRLine] = []
  var requestError: Error?

  let request = VNRecognizeTextRequest { req, err in
    if let err = err {
      requestError = err
      return
    }
    guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
    for obs in observations {
      if let top = obs.topCandidates(1).first {
        recognizedLines.append(OCRLine(text: top.string, confidence: top.confidence))
      }
    }
  }

  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = true
  request.recognitionLanguages = ["zh-Hans", "en-US"]
  request.automaticallyDetectsLanguage = true

  let handler = VNImageRequestHandler(url: imageURL, options: [:])
  do {
    try handler.perform([request])
  } catch {
    return OCRResponse(ok: false, lines: nil, error: "vision perform failed: \(error.localizedDescription)")
  }

  if let err = requestError {
    return OCRResponse(ok: false, lines: nil, error: "vision request error: \(err.localizedDescription)")
  }

  return OCRResponse(ok: true, lines: recognizedLines, error: nil)
}

func emit(_ resp: OCRResponse) {
  let encoder = JSONEncoder()
  if let data = try? encoder.encode(resp), let line = String(data: data, encoding: .utf8) {
    print(line)
    fflush(stdout)
  } else {
    print("{\"ok\":false,\"error\":\"json encode failed\"}")
    fflush(stdout)
  }
}

let args = CommandLine.arguments
if args.count >= 2 && args[1] == "--worker" {
  // 常驻模式：逐行读取图片路径并输出单行 JSON，避免每次冷启动 Vision 模型
  while let rawLine = readLine() {
    let path = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
    if path.isEmpty { continue }
    autoreleasepool {
      emit(recognizeFile(at: path))
    }
  }
  exit(0)
} else if args.count >= 2 {
  let resp = recognizeFile(at: args[1])
  emit(resp)
  exit(resp.ok ? 0 : 1)
} else {
  fputs("usage: vision-ocr [--worker | <image-path>]\n", stderr)
  exit(1)
}
