import { describe, expect, it } from 'vitest'
import {
  TEST_IMAGE_COLORS,
  buildVisionTestPng,
  visionTestAnswerMatches,
  visionTestDataUrl
} from '../src/main/testImage'

describe('vision test image', () => {
  it('builds a real PNG with the expected dimensions', () => {
    const png = buildVisionTestPng()
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(png.subarray(12, 16).toString('ascii')).toBe('IHDR')
    expect(png.readUInt32BE(16)).toBe(240)
    expect(png.readUInt32BE(20)).toBe(80)
    expect(visionTestDataUrl().startsWith('data:image/png;base64,')).toBe(true)
  })

  it('accepts only the right colour order', () => {
    expect(TEST_IMAGE_COLORS).toEqual(['blue', 'red', 'yellow'])
    expect(visionTestAnswerMatches('Blue, red, yellow')).toBe(true)
    expect(visionTestAnswerMatches('blue then red then yellow.')).toBe(true)
    expect(visionTestAnswerMatches('red, blue, yellow')).toBe(false)
    expect(visionTestAnswerMatches('I cannot see the image.')).toBe(false)
  })
})
