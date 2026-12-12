// 同尺寸、同字节数、不同颜色的虚构 PNG。
export async function colorBlocks(width: number, height: number) {
  const { crc32, deflateSync } = await import('node:zlib')
  function uint(n: number) {
    const bytes = Buffer.alloc(4)
    bytes.writeUInt32BE(n)
    return bytes
  }
  function chunk(type: string, data: Buffer) {
    const part = Buffer.concat([Buffer.from(type), data])
    return Buffer.concat([uint(data.length), part, uint(crc32(part))])
  }
  return [80, 120, 160].map(tone => {
    const header = Buffer.concat([uint(width), uint(height), Buffer.from([8, 2, 0, 0, 0])])
    const row = Buffer.concat([Buffer.of(0), Buffer.alloc(width * 3, tone)])
    const rows = deflateSync(Buffer.concat(Array(height).fill(row)), { level: 0 })
    const bytes = Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      chunk('IHDR', header),
      chunk('IDAT', rows),
      chunk('IEND', Buffer.alloc(0)),
    ])
    return { name: `虚构色块-${tone}.png`, dataUrl: `data:image/png;base64,${bytes.toString('base64')}` }
  })
}

// 两块 16 × 12 虚构纯色色块，分别用于 PNG 和 JPEG 接口验证。
export const png = {
  name: '虚构色块.png',
  dataUrl:
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAIAAADkharWAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAGElEQVQokWOQXOlOEmIY1bByNJQksYUBAC2oxsHln8MKAAAAAElFTkSuQmCC',
}
export const jpeg = {
  name: '虚构色块.jpeg',
  dataUrl:
    'data:image/jpeg;base64,/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAMABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABgf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCmAJ0RP//Z',
}
