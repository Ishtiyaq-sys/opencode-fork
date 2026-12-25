/** A short 16 kHz mono WAV with a loud tone, what a recorder captures when someone speaks. */
export function loudWav(): Uint8Array {
  const samples = 1600
  const buffer = new ArrayBuffer(44 + samples * 2)
  const view = new DataView(buffer)
  const text = (offset: number, value: string) => [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)))
  text(0, "RIFF")
  view.setUint32(4, 36 + samples * 2, true)
  text(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true)
  view.setUint32(28, 32000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, "data")
  view.setUint32(40, samples * 2, true)
  Array.from({ length: samples }, (_, i) => view.setInt16(44 + i * 2, i % 20 < 10 ? 10000 : -10000, true))
  return new Uint8Array(buffer)
}
