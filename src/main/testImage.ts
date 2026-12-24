import { deflateSync } from 'node:zlib'

/** Colors, left to right, in the generated vision test image. */
export const TEST_IMAGE_COLORS = ['blue', 'red', 'yellow'] as const

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i]!
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const name = Buffer.from(type, 'ascii')
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])), 0)
  return Buffer.concat([length, name, data, checksum])
}

/**
 * Builds a small PNG with three solid blocks: blue, red, yellow from left to
 * right. A text-only model cannot name them in order, so this is a real test
 * that the configured brain accepts and understands images.
 */
export function buildVisionTestPng(): Buffer {
  const width = 240
  const height = 80
  const stride = width * 3 + 1
  const raw = Buffer.alloc(stride * height)
  const background = [246, 248, 250] as const
  const blocks: Array<{ x: number; color: readonly [number, number, number] }> = [
    { x: 20, color: [31, 111, 255] },
    { x: 92, color: [229, 72, 77] },
    { x: 164, color: [245, 217, 10] }
  ]
  for (let y = 0; y < height; y += 1) {
    const row = y * stride
    raw[row] = 0 // filter: none
    for (let x = 0; x < width; x += 1) {
      let color: readonly [number, number, number] = background
      for (const block of blocks) {
        if (x >= block.x && x < block.x + 56 && y >= 12 && y < 68) color = block.color
      }
      const offset = row + 1 + x * 3
      raw[offset] = color[0]
      raw[offset + 1] = color[1]
      raw[offset + 2] = color[2]
    }
  }

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // colour type: truecolour RGB
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

export function visionTestDataUrl(): string {
  return `data:image/png;base64,${buildVisionTestPng().toString('base64')}`
}

export function visionTestAnswerMatches(reply: string): boolean {
  const lower = reply.toLowerCase()
  const positions = TEST_IMAGE_COLORS.map((color) => lower.indexOf(color))
  if (positions.some((position) => position < 0)) return false
  return positions[0]! < positions[1]! && positions[1]! < positions[2]!
}
