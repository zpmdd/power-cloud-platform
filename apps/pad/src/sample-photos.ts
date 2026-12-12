import { MAX_BYTES, type NewPhoto, photoInfo } from './photos'

export const samples = ['光伏阵列', '箱变外观', '设备铭牌'] as const
type Sample = (typeof samples)[number]

// 虚构图卡只在选择时绘制，不读取设备的相册或相机。
function drawSample(ctx: CanvasRenderingContext2D, name: Sample) {
  function rect(x: number, y: number, width: number, height: number, color: string) {
    ctx.fillStyle = color
    ctx.fillRect(x, y, width, height)
  }
  function text(content: string, x: number, y: number, size: number, color = '#fff') {
    ctx.fillStyle = color
    ctx.font = `bold ${size}px sans-serif`
    ctx.fillText(content, x, y)
  }
  const sky = ctx.createLinearGradient(0, 0, 0, 460)
  sky.addColorStop(0, '#65adc1')
  sky.addColorStop(1, '#e5efce')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, 1200, 800)
  ctx.fillStyle = '#ffe39a'
  ctx.beginPath()
  ctx.arc(950, 156, 82, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#719888'
  ctx.beginPath()
  for (const [x, y] of [
    [0, 270],
    [250, 180],
    [610, 360],
    [1030, 250],
    [1200, 310],
    [1200, 520],
    [0, 520],
  ]) {
    ctx.lineTo(x, y)
  }
  ctx.fill()
  rect(0, 430, 1200, 370, '#a4bb83')

  if (name === '光伏阵列') {
    for (let row = 0; row < 3; row++) {
      ctx.save()
      ctx.translate(0, 306 + row * 137)
      ctx.transform(1, 0, -0.48, 1, 0, 0)
      for (let x = -50; x < 1300; x += 193) {
        rect(x, 0, 186, 115, '#bcced2')
        for (let i = 0; i < 6; i++) {
          for (let j = 0; j < 4; j++) rect(x + 4 + i * 30, 4 + j * 27, 28, 25, row === 1 ? '#144663' : '#246282')
        }
      }
      ctx.restore()
    }
  } else if (name === '箱变外观') {
    rect(190, 597, 840, 55, '#738077')
    rect(224, 214, 772, 392, '#dce6df')
    rect(192, 174, 836, 56, '#1b6969')
    for (const x of [252, 499, 746]) {
      rect(x, 251, 221, 332, '#779393')
      rect(x + 3, 254, 215, 326, '#c3d4d0')
      for (let y = 0; y < 7; y++) rect(x + 30, 475 + y * 11, 161, 5, '#72918e')
      rect(x + 188, 382, 11, 55, '#314d4a')
    }
    rect(534, 295, 146, 63, '#1b6969')
    text('示意 02', 551, 339, 32)
  } else {
    rect(107, 91, 986, 544, '#526765')
    rect(121, 105, 958, 516, '#dae7e5')
    rect(157, 141, 886, 100, '#205658')
    text('设备资料卡', 188, 207, 46)
    for (const [index, label] of ['名称    逆变器示意装置', '型号    DEMO', '编号    样例 03'].entries()) {
      text(label, 185, 327 + 108 * index, 42, '#14393b')
      rect(157, 356 + 108 * index, 886, 2, '#8ba4a1')
    }
  }

  rect(0, 692, 1200, 108, '#103638')
  text(name, 50, 762, 43)
  text('电力云平台 · 虚构样例', 748, 758, 36, '#9af0ce')
}

export function makeSample(name: Sample): NewPhoto {
  const canvas = document.createElement('canvas')
  canvas.width = 1200
  canvas.height = 800
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前环境无法生成虚构照片。')
  drawSample(ctx, name)
  for (const quality of [0.88, 0.68, 0.48]) {
    const dataUrl = canvas.toDataURL('image/jpeg', quality)
    const { mime, size } = photoInfo(dataUrl)
    if (size <= MAX_BYTES) return { name: `虚构样例-${name}.${mime === 'image/png' ? 'png' : 'jpg'}`, dataUrl }
  }
  throw new Error('照片压缩后仍超过 512 KiB，请改选其他样例。')
}
