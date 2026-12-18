import Foundation
import Vision

struct OCRBox: Codable {
  let x: Double
  let y: Double
  let w: Double
  let h: Double
}

struct OCRToken: Codable {
  let text: String
  let lineIndex: Int
  let start: Int
  let end: Int
  let box: OCRBox
}

struct OCRLine: Codable {
  let text: String
  let confidence: Float
  let box: OCRBox
}

struct OCRResponse: Codable {
  let ok: Bool
  let lines: [OCRLine]?
  let tokens: [OCRToken]?
  let error: String?
}

func round4(_ v: Double) -> Double {
  return (min(max(v, 0.0), 1.0) * 10000.0).rounded() / 10000.0
}

func toTopLeftBox(_ rect: CGRect) -> OCRBox {
  let x = round4(Double(rect.origin.x))
  let y = round4(Double(1.0 - (rect.origin.y + rect.size.height)))
  let w = round4(Double(rect.size.width))
  let h = round4(Double(rect.size.height))
  return OCRBox(x: x, y: y, w: w, h: h)
}

let wordRegex = try! NSRegularExpression(pattern: "[A-Za-z]+(?:[-'’‘][A-Za-z]+)*")

func recognizeFile(at imagePath: String) -> OCRResponse {
  let imageURL = URL(fileURLWithPath: imagePath)
  guard FileManager.default.fileExists(atPath: imagePath) else {
    return OCRResponse(ok: false, lines: nil, tokens: nil, error: "file not found: \(imagePath)")
  }

  var recognizedLines: [OCRLine] = []
  var recognizedTokens: [OCRToken] = []
  var requestError: Error?

  let request = VNRecognizeTextRequest { req, err in
    if let err = err {
      requestError = err
      return
    }
    guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
    for obs in observations {
      guard let top = obs.topCandidates(1).first else { continue }
      let lineIndex = recognizedLines.count
      let lineBox = toTopLeftBox(obs.boundingBox)
      let text = top.string
      recognizedLines.append(OCRLine(text: text, confidence: top.confidence, box: lineBox))

      let ns = text as NSString
      let fullLen = ns.length
      if fullLen == 0 { continue }
      let matches = wordRegex.matches(in: text, range: NSRange(location: 0, length: fullLen))
      for m in matches {
        guard let swiftRange = Range(m.range, in: text) else { continue }
        let tokenStr = String(text[swiftRange])
        let tokenBox: OCRBox
        if let rectObs = try? top.boundingBox(for: swiftRange) {
          tokenBox = toTopLeftBox(rectObs.boundingBox)
        } else {
          // 兜底：按字符偏移在行框内线性插值
          let fx = Double(m.range.location) / Double(fullLen)
          let fw = Double(m.range.length) / Double(fullLen)
          tokenBox = OCRBox(
            x: round4(lineBox.x + lineBox.w * fx),
            y: lineBox.y,
            w: round4(lineBox.w * fw),
            h: lineBox.h
          )
        }
        recognizedTokens.append(OCRToken(
          text: tokenStr,
          lineIndex: lineIndex,
          start: m.range.location,
          end: m.range.location + m.range.length,
          box: tokenBox
        ))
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
    return OCRResponse(ok: false, lines: nil, tokens: nil, error: "vision perform failed: \(error.localizedDescription)")
  }

  if let err = requestError {
    return OCRResponse(ok: false, lines: nil, tokens: nil, error: "vision request error: \(err.localizedDescription)")
  }

  return OCRResponse(ok: true, lines: recognizedLines, tokens: recognizedTokens, error: nil)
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
