// Niezależne sprawdzenie plików PDF systemowym czytnikiem macOS (PDFKit, Quartz). Tylko do testów.
//   swiftc -O pdfkit.swift -o pdfkit
//   ./pdfkit info plik.pdf [hasło]          jedna linia JSON: strony, wymiary, obrót, tekst, zakładki, adnotacje, właściwości
//   ./pdfkit lock wej.pdf wyj.pdf UŻYTKOWNIK WŁAŚCICIEL    kopia z hasłem (puste hasło użytkownika = tylko hasło właściciela)
//   ./pdfkit text wyj.pdf "Zażółć gęślą jaźń" 3            plik z osadzoną czcionką i polskim tekstem, 3 strony
import Foundation
import PDFKit
import CoreText

let a = CommandLine.arguments
func fail(_ m: String) -> Never { FileHandle.standardError.write((m + "\n").data(using: .utf8)!); exit(2) }
guard a.count >= 3 else { fail("pdfkit info|lock|text …") }

if a[1] == "info" {
  guard let doc = PDFDocument(url: URL(fileURLWithPath: a[2])) else { print("{\"open\":false}"); exit(0) }
  var out: [String: Any] = ["open": true, "encrypted": doc.isEncrypted, "locked": doc.isLocked]
  if doc.isLocked, a.count > 3 { out["unlocked"] = doc.unlock(withPassword: a[3]) }
  out["allowsCopying"] = doc.allowsCopying
  out["pages"] = doc.pageCount
  var attrs: [String: String] = [:]
  for (k, v) in doc.documentAttributes ?? [:] { attrs["\(k)"] = "\(v)" }
  out["attributes"] = attrs
  var titles: [String] = []
  func walk(_ o: PDFOutline?) { guard let o = o else { return }; for i in 0..<o.numberOfChildren { if let c = o.child(at: i) { titles.append(c.label ?? ""); walk(c) } } }
  walk(doc.outlineRoot)
  out["outline"] = titles
  var pages: [[String: Any]] = []
  for i in 0..<doc.pageCount {
    guard let p = doc.page(at: i) else { continue }
    let m = p.bounds(for: .mediaBox), c = p.bounds(for: .cropBox)
    var ann: [[String: Any]] = []
    for x in p.annotations {
      var d: [String: Any] = ["type": x.type ?? ""]
      if let u = x.url { d["url"] = u.absoluteString }
      if let dest = x.destination, let dp = dest.page { d["goto"] = doc.index(for: dp) }
      if let act = x.action as? PDFActionGoTo, let dp = act.destination.page { d["goto"] = doc.index(for: dp) }
      if let v = x.widgetStringValue { d["value"] = v }
      if let f = x.fieldName { d["field"] = f }
      ann.append(d)
    }
    pages.append(["media": [m.origin.x, m.origin.y, m.size.width, m.size.height], "crop": [c.origin.x, c.origin.y, c.size.width, c.size.height], "rotation": p.rotation, "text": p.string ?? "", "annotations": ann, "label": p.label ?? ""])
  }
  out["pageList"] = pages
  let data = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
  print(String(data: data, encoding: .utf8)!)
} else if a[1] == "lock" {
  guard a.count >= 6, let doc = PDFDocument(url: URL(fileURLWithPath: a[2])) else { fail("lock: nie otworzyłem pliku") }
  var opt: [PDFDocumentWriteOption: Any] = [.ownerPasswordOption: a[5]]
  if !a[4].isEmpty { opt[.userPasswordOption] = a[4] }
  if !doc.write(to: URL(fileURLWithPath: a[3]), withOptions: opt) { fail("lock: zapis się nie udał") }
} else if a[1] == "text" {
  guard a.count >= 5, let n = Int(a[4]) else { fail("text wyj.pdf napis strony") }
  var media = CGRect(x: 0, y: 0, width: 595, height: 842)
  guard let ctx = CGContext(URL(fileURLWithPath: a[2]) as CFURL, mediaBox: &media, nil) else { fail("text: nie utworzyłem pliku") }
  for i in 1...n {
    ctx.beginPDFPage(nil)
    let font = CTFontCreateWithName("Helvetica Neue" as CFString, 22, nil)
    let s = NSAttributedString(string: "\(a[3]) \(i)", attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font])
    let line = CTLineCreateWithAttributedString(s)
    ctx.textPosition = CGPoint(x: 60, y: 760)
    CTLineDraw(line, ctx)
    ctx.setFillColor(red: 0.2, green: 0.6, blue: 0.5, alpha: 1)
    ctx.fill(CGRect(x: 60, y: 600 - CGFloat(i * 20), width: 240, height: 80))
    ctx.endPDFPage()
  }
  ctx.closePDF()
} else { fail("nieznane polecenie") }
