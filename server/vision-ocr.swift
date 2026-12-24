import Foundation
import Vision
import ImageIO
import CoreGraphics
import CoreImage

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

struct RawToken {
  let text: String
  let start: Int
  let end: Int
  let box: OCRBox
}

struct CandidateLine {
  let tileIndex: Int
  let line: OCRLine
  let tokens: [RawToken]
  let cutDistance: Double
}

enum SliceAxis {
  case none
  case vertical
  case horizontal
}

struct TileSpec {
  let index: Int
  let cropRect: CGRect
  let ownStart: Double
  let ownEnd: Double
  let eps: Double
  let hasStartCut: Bool
  let hasEndCut: Bool
}

let wordRegex = try! NSRegularExpression(pattern: "[A-Za-z]+(?:[-'’‘][A-Za-z]+)*")
let sharedCIContext = CIContext()

func round5(_ v: Double) -> Double {
  return (min(max(v, 0.0), 1.0) * 100000.0).rounded() / 100000.0
}

func toTopLeftBox(_ rect: CGRect) -> OCRBox {
  let x = round5(Double(rect.origin.x))
  let y = round5(Double(1.0 - (rect.origin.y + rect.size.height)))
  let w = round5(Double(rect.size.width))
  let h = round5(Double(rect.size.height))
  return OCRBox(x: x, y: y, w: w, h: h)
}

func toFullTopLeftBox(_ rect: CGRect, cropRect: CGRect, fullWidth: Int, fullHeight: Int) -> OCRBox {
  let fw = Double(fullWidth)
  let fh = Double(fullHeight)
  let localLeft = Double(rect.origin.x)
  let localTop = Double(1.0 - (rect.origin.y + rect.size.height))
  let localW = Double(rect.size.width)
  let localH = Double(rect.size.height)

  let fullX = (Double(cropRect.origin.x) + localLeft * Double(cropRect.size.width)) / fw
  let fullY = (Double(cropRect.origin.y) + localTop * Double(cropRect.size.height)) / fh
  let fullW = (localW * Double(cropRect.size.width)) / fw
  let fullH = (localH * Double(cropRect.size.height)) / fh
  return OCRBox(x: round5(fullX), y: round5(fullY), w: round5(fullW), h: round5(fullH))
}

func loadOrientedCGImage(at imageURL: URL) -> CGImage? {
  guard let src = CGImageSourceCreateWithURL(imageURL as CFURL, nil),
        let raw = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
    return nil
  }
  var orientation: Int32 = 1
  if let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
     let rawOrient = props[kCGImagePropertyOrientation] as? NSNumber {
    orientation = rawOrient.int32Value
  }
  if orientation == 1 {
    return raw
  }
  let oriented = CIImage(cgImage: raw).oriented(forExifOrientation: orientation)
  return sharedCIContext.createCGImage(oriented, from: oriented.extent)
}

func buildAxisSegments(totalLen: Int, crossLen: Int, maxTiles: Int = 32) -> [(start: Int, end: Int, tileLen: Int, overlap: Int)] {
  var tileLen = max(400, Int((Double(crossLen) * 2.0).rounded()))
  if tileLen >= totalLen {
    return [(0, totalLen, totalLen, 0)]
  }
  var overlap = max(48, Int((Double(tileLen) * 0.16).rounded()))

  func generateRanges(len: Int, ov: Int) -> [(Int, Int)] {
    let st = max(1, len - ov)
    var ranges: [(Int, Int)] = []
    var start = 0
    while start < totalLen {
      var end = min(totalLen, start + len)
      if end - start < len && totalLen > len {
        let shifted = max(0, totalLen - len)
        if let last = ranges.last, shifted <= last.0 {
          break
        }
        start = shifted
        end = totalLen
      }
      ranges.append((start, end))
      if end >= totalLen { break }
      start += st
    }
    return ranges
  }

  var ranges = generateRanges(len: tileLen, ov: overlap)
  if ranges.count > maxTiles {
    let est = Int(ceil(Double(totalLen) / (1.0 + Double(maxTiles - 1) * 0.84)))
    tileLen = max(tileLen, est)
    overlap = max(48, Int((Double(tileLen) * 0.16).rounded()))
    ranges = generateRanges(len: tileLen, ov: overlap)
    while ranges.count > maxTiles && tileLen < totalLen {
      tileLen = min(totalLen, Int(ceil(Double(tileLen) * 1.1)))
      overlap = max(48, Int((Double(tileLen) * 0.16).rounded()))
      ranges = generateRanges(len: tileLen, ov: overlap)
    }
  }
  return ranges.map { ($0.0, $0.1, tileLen, overlap) }
}

func buildTiles(width: Int, height: Int) -> (tiles: [TileSpec], axis: SliceAxis) {
  let w = Double(width)
  let h = Double(height)
  if w <= 0 || h <= 0 {
    return ([], .none)
  }

  if h / w > 2.2 {
    let segs = buildAxisSegments(totalLen: height, crossLen: width)
    if segs.count <= 1 {
      return ([TileSpec(index: 0, cropRect: CGRect(x: 0, y: 0, width: width, height: height), ownStart: 0.0, ownEnd: 1.0, eps: 0.0, hasStartCut: false, hasEndCut: false)], .none)
    }
    var tiles: [TileSpec] = []
    for i in 0..<segs.count {
      let cur = segs[i]
      let ownStart = (i == 0) ? 0.0 : Double(cur.start + segs[i - 1].end) / 2.0 / h
      let ownEnd = (i == segs.count - 1) ? 1.0 : Double(segs[i + 1].start + cur.end) / 2.0 / h
      let eps = min(0.015 * Double(cur.tileLen) / h, 0.25 * Double(cur.overlap) / h)
      tiles.append(TileSpec(
        index: i,
        cropRect: CGRect(x: 0, y: cur.start, width: width, height: cur.end - cur.start),
        ownStart: ownStart,
        ownEnd: ownEnd,
        eps: eps,
        hasStartCut: i > 0,
        hasEndCut: i < segs.count - 1
      ))
    }
    return (tiles, .vertical)
  }

  if w / h > 2.5 {
    let segs = buildAxisSegments(totalLen: width, crossLen: height)
    if segs.count <= 1 {
      return ([TileSpec(index: 0, cropRect: CGRect(x: 0, y: 0, width: width, height: height), ownStart: 0.0, ownEnd: 1.0, eps: 0.0, hasStartCut: false, hasEndCut: false)], .none)
    }
    var tiles: [TileSpec] = []
    for i in 0..<segs.count {
      let cur = segs[i]
      let ownStart = (i == 0) ? 0.0 : Double(cur.start + segs[i - 1].end) / 2.0 / w
      let ownEnd = (i == segs.count - 1) ? 1.0 : Double(segs[i + 1].start + cur.end) / 2.0 / w
      let eps = min(0.015 * Double(cur.tileLen) / w, 0.25 * Double(cur.overlap) / w)
      tiles.append(TileSpec(
        index: i,
        cropRect: CGRect(x: cur.start, y: 0, width: cur.end - cur.start, height: height),
        ownStart: ownStart,
        ownEnd: ownEnd,
        eps: eps,
        hasStartCut: i > 0,
        hasEndCut: i < segs.count - 1
      ))
    }
    return (tiles, .horizontal)
  }

  return ([TileSpec(index: 0, cropRect: CGRect(x: 0, y: 0, width: width, height: height), ownStart: 0.0, ownEnd: 1.0, eps: 0.0, hasStartCut: false, hasEndCut: false)], .none)
}

func boxesDuplicate(_ a: OCRBox, _ b: OCRBox) -> Bool {
  let ax2 = a.x + a.w
  let ay2 = a.y + a.h
  let bx2 = b.x + b.w
  let by2 = b.y + b.h
  let vOverlap = max(0.0, min(ay2, by2) - max(a.y, b.y))
  let hOverlap = max(0.0, min(ax2, bx2) - max(a.x, b.x))
  let minH = min(a.h, b.h)
  let minW = min(a.w, b.w)
  if minH <= 0.0 || minW <= 0.0 { return false }
  return (vOverlap / minH) >= 0.45 && (hOverlap / minW) >= 0.35
}

func sortReadingOrder(_ items: [CandidateLine]) -> [CandidateLine] {
  if items.count <= 1 { return items }
  let sortedByY = items.sorted { a, b in
    let cyA = a.line.box.y + a.line.box.h / 2.0
    let cyB = b.line.box.y + b.line.box.h / 2.0
    if cyA != cyB { return cyA < cyB }
    return a.line.box.x < b.line.box.x
  }

  var rows: [[CandidateLine]] = []
  var rowAvgCy: [Double] = []
  var rowMinH: [Double] = []

  for item in sortedByY {
    let cy = item.line.box.y + item.line.box.h / 2.0
    let h = item.line.box.h
    if let lastIdx = rows.indices.last {
      let thresh = 0.5 * min(rowMinH[lastIdx], h)
      if abs(cy - rowAvgCy[lastIdx]) <= thresh {
        let count = Double(rows[lastIdx].count)
        rows[lastIdx].append(item)
        rowAvgCy[lastIdx] = (rowAvgCy[lastIdx] * count + cy) / (count + 1.0)
        rowMinH[lastIdx] = min(rowMinH[lastIdx], h)
        continue
      }
    }
    rows.append([item])
    rowAvgCy.append(cy)
    rowMinH.append(h)
  }

  var out: [CandidateLine] = []
  out.reserveCapacity(items.count)
  for var row in rows {
    row.sort { $0.line.box.x < $1.line.box.x }
    out.append(contentsOf: row)
  }
  return out
}

func performVisionRequest(
  handler: VNImageRequestHandler,
  tile: TileSpec,
  axis: SliceAxis,
  fullWidth: Int,
  fullHeight: Int,
  useDirectFullCoords: Bool
) throws -> [CandidateLine] {
  var collected: [CandidateLine] = []
  var requestError: Error?

  let request = VNRecognizeTextRequest { req, err in
    if let err = err {
      requestError = err
      return
    }
    guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
    for obs in observations {
      guard let top = obs.topCandidates(1).first else { continue }
      let lineBox = useDirectFullCoords
        ? toTopLeftBox(obs.boundingBox)
        : toFullTopLeftBox(obs.boundingBox, cropRect: tile.cropRect, fullWidth: fullWidth, fullHeight: fullHeight)
      let text = top.string

      var cutDist = Double.infinity
      if axis == .vertical {
        let cy = lineBox.y + lineBox.h / 2.0
        if cy < tile.ownStart - tile.eps || cy > tile.ownEnd + tile.eps {
          continue
        }
        let fh = Double(fullHeight)
        if tile.hasStartCut {
          cutDist = min(cutDist, max(0.0, lineBox.y * fh - Double(tile.cropRect.origin.y)))
        }
        if tile.hasEndCut {
          cutDist = min(cutDist, max(0.0, Double(tile.cropRect.origin.y + tile.cropRect.size.height) - (lineBox.y + lineBox.h) * fh))
        }
      } else if axis == .horizontal {
        let cx = lineBox.x + lineBox.w / 2.0
        if cx < tile.ownStart - tile.eps || cx > tile.ownEnd + tile.eps {
          continue
        }
        let fw = Double(fullWidth)
        if tile.hasStartCut {
          cutDist = min(cutDist, max(0.0, lineBox.x * fw - Double(tile.cropRect.origin.x)))
        }
        if tile.hasEndCut {
          cutDist = min(cutDist, max(0.0, Double(tile.cropRect.origin.x + tile.cropRect.size.width) - (lineBox.x + lineBox.w) * fw))
        }
      }

      var rawTokens: [RawToken] = []
      let ns = text as NSString
      let fullLen = ns.length
      if fullLen > 0 {
        let matches = wordRegex.matches(in: text, range: NSRange(location: 0, length: fullLen))
        for m in matches {
          guard let swiftRange = Range(m.range, in: text) else { continue }
          let tokenStr = String(text[swiftRange])
          let tokenBox: OCRBox
          if let rectObs = try? top.boundingBox(for: swiftRange) {
            tokenBox = useDirectFullCoords
              ? toTopLeftBox(rectObs.boundingBox)
              : toFullTopLeftBox(rectObs.boundingBox, cropRect: tile.cropRect, fullWidth: fullWidth, fullHeight: fullHeight)
          } else {
            // 兜底：按字符偏移在行框内线性插值
            let fx = Double(m.range.location) / Double(fullLen)
            let fw = Double(m.range.length) / Double(fullLen)
            tokenBox = OCRBox(
              x: round5(lineBox.x + lineBox.w * fx),
              y: lineBox.y,
              w: round5(lineBox.w * fw),
              h: lineBox.h
            )
          }
          rawTokens.append(RawToken(
            text: tokenStr,
            start: m.range.location,
            end: m.range.location + m.range.length,
            box: tokenBox
          ))
        }
      }

      collected.append(CandidateLine(
        tileIndex: tile.index,
        line: OCRLine(text: text, confidence: top.confidence, box: lineBox),
        tokens: rawTokens,
        cutDistance: cutDist
      ))
    }
  }

  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = true
  request.recognitionLanguages = ["zh-Hans", "en-US"]
  request.automaticallyDetectsLanguage = true

  try handler.perform([request])
  if let err = requestError {
    throw err
  }
  return collected
}

func recognizeFile(at imagePath: String) -> OCRResponse {
  let imageURL = URL(fileURLWithPath: imagePath)
  guard FileManager.default.fileExists(atPath: imagePath) else {
    return OCRResponse(ok: false, lines: nil, tokens: nil, error: "file not found: \(imagePath)")
  }

  var allCandidates: [CandidateLine] = []
  var usedTiling = false

  if let cgImage = loadOrientedCGImage(at: imageURL) {
    let width = cgImage.width
    let height = cgImage.height
    let (tiles, axis) = buildTiles(width: width, height: height)
    usedTiling = tiles.count > 1

    do {
      for tile in tiles {
        let tileImage: CGImage
        if tiles.count == 1 {
          tileImage = cgImage
        } else if let cropped = cgImage.cropping(to: tile.cropRect) {
          tileImage = cropped
        } else {
          continue
        }
        let handler = VNImageRequestHandler(cgImage: tileImage, options: [:])
        let found = try performVisionRequest(
          handler: handler,
          tile: tile,
          axis: axis,
          fullWidth: width,
          fullHeight: height,
          useDirectFullCoords: tiles.count == 1
        )
        allCandidates.append(contentsOf: found)
      }
    } catch {
      return OCRResponse(ok: false, lines: nil, tokens: nil, error: "vision perform failed: \(error.localizedDescription)")
    }
  } else {
    // 兜底：若 CGImageSource 无法解码（罕见格式），回退 URL 整图识别
    let handler = VNImageRequestHandler(url: imageURL, options: [:])
    let fullTile = TileSpec(index: 0, cropRect: .zero, ownStart: 0.0, ownEnd: 1.0, eps: 0.0, hasStartCut: false, hasEndCut: false)
    do {
      allCandidates = try performVisionRequest(
        handler: handler,
        tile: fullTile,
        axis: .none,
        fullWidth: 1,
        fullHeight: 1,
        useDirectFullCoords: true
      )
    } catch {
      return OCRResponse(ok: false, lines: nil, tokens: nil, error: "vision perform failed: \(error.localizedDescription)")
    }
  }

  var accepted: [CandidateLine] = []
  if usedTiling {
    let prioritized = allCandidates.sorted { a, b in
      let da = min(a.cutDistance, 120.0)
      let db = min(b.cutDistance, 120.0)
      if da != db { return da > db }
      if a.line.confidence != b.line.confidence { return a.line.confidence > b.line.confidence }
      if a.line.text.count != b.line.text.count { return a.line.text.count > b.line.text.count }
      return a.line.box.w > b.line.box.w
    }
    for cand in prioritized {
      var dup = false
      for prev in accepted {
        if prev.tileIndex != cand.tileIndex && boxesDuplicate(prev.line.box, cand.line.box) {
          dup = true
          break
        }
      }
      if !dup {
        accepted.append(cand)
      }
    }
    accepted = sortReadingOrder(accepted)
  } else {
    accepted = allCandidates
  }

  var recognizedLines: [OCRLine] = []
  var recognizedTokens: [OCRToken] = []
  recognizedLines.reserveCapacity(accepted.count)

  for (idx, item) in accepted.enumerated() {
    recognizedLines.append(item.line)
    for tok in item.tokens {
      recognizedTokens.append(OCRToken(
        text: tok.text,
        lineIndex: idx,
        start: tok.start,
        end: tok.end,
        box: tok.box
      ))
    }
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
