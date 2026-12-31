// 去背：macOS Vision 前景分割。用法：swift matte.swift <輸入資料夾> <輸出資料夾>
import CoreImage
import Foundation
import Vision

let args = CommandLine.arguments
let files = try FileManager.default.contentsOfDirectory(atPath: args[1]).filter { $0.hasSuffix(".jpg") }.sorted()
let ctx = CIContext()
for f in files {
    let handler = VNImageRequestHandler(url: URL(fileURLWithPath: "\(args[1])/\(f)"))
    let req = VNGenerateForegroundInstanceMaskRequest()
    try handler.perform([req])
    guard let r = req.results?.first else { print("\(f) 找不到主體"); continue }
    for i in r.allInstances {
        let m = CIImage(cvPixelBuffer: try r.generateScaledMaskForImage(forInstances: [i], from: handler))
        let out = URL(fileURLWithPath: "\(args[2])/\(f.prefix(3))_\(i).png")
        try ctx.writePNGRepresentation(of: m, to: out, format: .L8, colorSpace: CGColorSpace(name: CGColorSpace.linearGray)!)
    }
    print(f, r.allInstances.count, terminator: "; ")
}
