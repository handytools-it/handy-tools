// Czyta kody z plików PNG systemowym czytnikiem macOS (Vision). Niezależny od narzędzia: służy tylko do testów.
// Dla każdego pliku wypisuje jedną linię: odczytany tekst zapisany w base64 albo "-", gdy kodu nie odczytał.
//   swiftc -O decode.swift -o decode && ./decode kod1.png kod2.png
import Foundation
import Vision
import ImageIO
for p in CommandLine.arguments.dropFirst() {
  let url = URL(fileURLWithPath: p)
  guard let src = CGImageSourceCreateWithURL(url as CFURL, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { print("-"); continue }
  let req = VNDetectBarcodesRequest()
  req.symbologies = [.qr]
  try? VNImageRequestHandler(cgImage: img, options: [:]).perform([req])
  if let text = (req.results ?? []).compactMap({ $0.payloadStringValue }).first { print(Data(text.utf8).base64EncodedString()) } else { print("-") }
}
