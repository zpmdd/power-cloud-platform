import { ArrowDown, ArrowUp, FolderOpen, ImagePlus, Maximize2, X } from 'lucide-preact'
import { type ComponentChildren, createContext } from 'preact'
import { useContext, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { CaptureButton } from './CaptureButton'
import { type FileSelection, readLocalPhoto } from './local-photo'
import { MAX_PHOTOS, type NewPhoto, photoDigest, type PhotoInput, type PhotoRef } from './photos'
import { makeSample, samples } from './sample-photos'
import { readPhoto, type Task } from './tasks'
import './photos.css'

export const PhotoReader = createContext(readPhoto)

export interface ProductionSource {
  id: string
  stationId: string
  status: string
  history: { action: string }[]
  photos: PhotoRef[]
  readOriginal: (photo: PhotoRef, signal: AbortSignal) => Promise<Blob>
}
type Source = Task | ProductionSource

// 同组重名按页面折叠空白后的效果识别，原文件名和发送顺序保持不变。
function captions(photos: (PhotoRef | NewPhoto)[], source: string) {
  const names = new Set(photos.map(photo => photo.name.trim().replace(/\s+/g, ' ')))
  return photos.map((_, index) =>
    names.size === photos.length ? source : `${source} · 第 ${index + 1} 张，共 ${photos.length} 张`,
  )
}

interface TileProps {
  task: Source
  photo: PhotoRef | NewPhoto
  caption: string
  order?: string
  children?: ComponentChildren
}

function photoLabel(name: string, caption: string, order?: string) {
  return [name, caption, order].filter(Boolean).join(' · ')
}

function PhotoTile({ task, photo, caption, order, children }: TileProps) {
  const loadPhoto = useContext(PhotoReader)
  const dialog = useRef<HTMLDialogElement>(null)
  const [preview, setPreview] = useState('')
  const [error, setError] = useState('')
  const local = 'dataUrl' in photo
  const url = local ? photo.dataUrl : preview
  const label = photoLabel(photo.name, caption, order)

  useLayoutEffect(() => {
    if ('dataUrl' in photo || error) return
    const controller = new AbortController()
    const modal = dialog.current
    let objectUrl = ''
    setPreview('')
    const reading =
      'readOriginal' in task ? task.readOriginal(photo, controller.signal) : loadPhoto(task, photo, controller.signal)
    reading
      .then(blob => {
        if (controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setPreview(objectUrl)
      })
      .catch(reason => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error && !(reason instanceof TypeError) ? reason.message : '无法读取照片。')
      })
    return () => {
      controller.abort()
      if (modal?.open) modal.close()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [task, photo, error, loadPhoto])

  return (
    <div class="photo-tile">
      {error ? (
        <div class="picture-error">
          <p role="alert">{error}</p>
          {!local && (
            <button type="button" aria-label={`重新读取 ${label}`} onClick={() => setError('')}>
              重新读取
            </button>
          )}
        </div>
      ) : (
        <button
          type="button"
          class="picture-open"
          disabled={!url}
          aria-label={`查看大图 ${label}`}
          onClick={() => dialog.current?.showModal()}
        >
          {url ? (
            <>
              <img alt={photo.name} src={url} onError={() => setError('照片无法显示。')} />
              <Maximize2 size={18} />
            </>
          ) : (
            '读取中…'
          )}
        </button>
      )}
      <p class="photo-name">
        {photo.name}
        <small>{caption}</small>
        {order && <small class="photo-order">{order}</small>}
      </p>
      {children}
      <dialog ref={dialog} class="lightbox" aria-label={`照片预览 ${label}`}>
        <div>
          <strong>{label}</strong>
          <button type="button" aria-label="关闭大图" onClick={() => dialog.current?.close()}>
            <X size={24} />
          </button>
        </div>
        {url && !error && <img alt={photo.name} src={url} />}
      </dialog>
    </div>
  )
}

interface GalleryProps {
  task: Source
  photos: PhotoRef[]
  round: number
}

export function Gallery({ task, photos, round }: GalleryProps) {
  const labels = captions(photos, `第 ${round} 次填报`)
  return (
    <div class="photo-grid" key={JSON.stringify([task.stationId, task.id, round])}>
      {photos.map((photo, index) => (
        <PhotoTile key={photo.id} task={task} photo={photo} caption={labels[index]} />
      ))}
    </div>
  )
}

export function HistoryPhotos({ task, photos, round }: GalleryProps) {
  const [open, setOpen] = useState(false)
  return (
    <div class="history-photos">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${open ? '收起' : '查看'}第 ${round} 次填报照片（${photos.length} 张）`}
        onClick={() => setOpen(!open)}
      >
        {open ? '收起' : '查看'}本次照片（{photos.length} 张）
      </button>
      {open && <Gallery task={task} photos={photos} round={round} />}
    </div>
  )
}

interface PickerProps {
  task: Source
  fileSelection: FileSelection
  photos: PhotoInput[]
  missing: number
  missingReferences?: number
  locked: boolean
  onChange: (photos: PhotoInput[], missing: number, references: number) => void
}

// 选图身份随本页的草稿对象保留，切回任务时仍能识别图卡。文件可以重名，也可以和图卡同名。
const selections = new WeakMap<NewPhoto, { key: number; sample?: string }>()
let nextKey = 0

export function DraftPictures({ task, photos, original }: { task: Source; photos: PhotoInput[]; original?: Task }) {
  return (
    <div class="photo-grid">
      {photos.map((photo, index) => {
        const caption = `原稿第 ${index + 1} 张`
        if ('dataUrl' in photo)
          return <PhotoTile key={index} task={task} photo={photo} caption={`${caption} · 本页新图`} />
        const retained = original?.photos?.find(ref => ref.id === photo.id)
        if (!original || !retained) return null
        // 旧服务可能只在新旧记录中的一处提供沿用图摘要。
        const source = photoDigest(original, photo.id) ? original : task
        return <PhotoTile key={index} task={source} photo={retained} caption={`${caption} · 沿用图`} />
      })}
    </div>
  )
}

export function PhotoOrder({
  photos,
  previous,
  move,
}: {
  photos: PhotoInput[]
  previous: PhotoRef[]
  move?: (index: number, delta: number) => void
}) {
  return (
    <ol class="photo-sequence" aria-label="本次照片顺序">
      {photos.map((entry, index) => {
        const original = 'id' in entry ? previous.findIndex(p => p.id === entry.id) : -1
        return (
          <li key={index}>
            <span>
              <strong>
                第 {index + 1} 张 ·{' '}
                {'id' in entry ? (original < 0 ? '原引用待核对' : `沿用上次第 ${original + 1} 张`) : '新图'}
              </strong>
              {'id' in entry ? previous[original]?.name : entry.name}
            </span>
            {move && photos.length > 1 && (
              <>
                <button
                  type="button"
                  disabled={!index}
                  aria-label={`前移第 ${index + 1} 张`}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp size={20} />
                </button>
                <button
                  type="button"
                  disabled={index === photos.length - 1}
                  aria-label={`后移第 ${index + 1} 张`}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown size={20} />
                </button>
              </>
            )}
          </li>
        )
      })}
    </ol>
  )
}

export function PhotoPicker({
  task, fileSelection, photos, missing, missingReferences = 0, locked, onChange,
}: PickerProps) {
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const production = 'readOriginal' in task
  const title = production ? '生产执行照片' : '巡检照片'
  const previous = task.status === 'returned' ? (task.photos ?? []) : []
  const full = photos.length >= MAX_PHOTOS
  // 已丢失的新图只允许重选或明确放弃，不能让旧图占满它们的名额。
  const missingNew = missing - missingReferences
  const cannotRetain = photos.length + missingNew >= MAX_PHOTOS
  const cannotPick = locked || full || fileSelection.disabled
  const fresh = photos.filter((photo): photo is NewPhoto => 'dataUrl' in photo)
  const round = task.history.filter(event => event.action === 'submit').length
  const previousLabels = captions(previous, `第 ${round} 次填报`)
  const freshSource = `第 ${round + 1} 次填报 · 新图`
  const freshLabels = captions(fresh, freshSource)
  // 上轮照片按原顺序陈列，提交顺序由本次保留与新选的先后共同决定。
  function orderOf(photo?: PhotoInput) {
    if (!photo || (!production && fresh.length === photos.length)) return
    return `本次第 ${photos.indexOf(photo) + 1} 张，共 ${photos.length} 张`
  }

  function add(photo: PhotoInput) {
    setError('')
    if ('id' in photo) {
      if (cannotRetain) return
      const remaining = Math.max(0, missingReferences - 1)
      onChange([...photos, photo], missingNew + remaining, remaining)
    } else {
      const remaining = Math.max(0, missing - 1)
      onChange([...photos, photo], remaining, Math.min(remaining, missingReferences))
    }
  }

  function move(index: number, delta: number) {
    const next = [...photos]
    const [item] = next.splice(index, 1)
    next.splice(index + delta, 0, item)
    onChange(next, missing, missingReferences)
  }

  function addNew(photo: NewPhoto, sample?: string) {
    const selected = { ...photo }
    selections.set(selected, { key: ++nextKey, sample })
    add(selected)
  }

  async function selectFile(element: HTMLInputElement) {
    const files = Array.from(element.files ?? [])
    element.value = ''
    if (!files.length || cannotPick || !element.isConnected) return
    if (files.length !== 1) {
      setError('请每次选择一张图片。')
      return
    }
    if (production && Array.from(files[0].name.trim()).length > 100) {
      setError('生产照片文件名请控制在 100 字以内。')
      return
    }
    setError('')
    try {
      await fileSelection.read(
        signal => readLocalPhoto(files[0], signal),
        photo => {
          if (input.current === element) addNew(photo)
        },
      )
    } catch (reason) {
      setError(
        reason instanceof Error && !(reason instanceof DOMException) ? reason.message : '读取失败，请重新选择图片。',
      )
    }
  }

  function remove(photo: PhotoInput) {
    setError('')
    onChange(
      photos.filter(entry => entry !== photo),
      missing,
      missingReferences,
    )
  }

  function choose(name: (typeof samples)[number]) {
    try {
      addNew(makeSample(name), name)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '样例生成失败，请重新选择。')
    }
  }

  return (
    <section class="photo-picker" aria-label={title}>
      <h3>
        {title}{' '}
        <small>
          选填 · 已选 {photos.length} / {MAX_PHOTOS}
        </small>
      </h3>
      <p>请勿选择真实人员或现场照片，也不能使用真实客户资料。本机选图保留原件，可能含拍摄时间和位置。</p>
      <p>仅拍纸质虚构样例。设备可能改为选图，拍摄入口会先生成副本供确认。</p>
      <p>PNG 或 JPEG，每张提交时最多 512 KiB。新图只留在本页，提交时才发送，重开草稿需重选。</p>
      {missing > 0 && (
        <aside role="alert" class="needs-photos">
          <p>草稿中还有 {missing} 张照片需要重新选择。请补选，或明确放弃这部分照片。</p>
          {missingNew > 0 && previous.length > 0 && <p>已为 {missingNew} 张新图留位。保留旧图不能代替重选新图。</p>}
          {missingReferences > 0 && <p>有 {missingReferences} 张旧图已失效，可改选上次提交的照片或新图。</p>}
          <button type="button" class="outline" disabled={locked} onClick={() => onChange(photos, 0, 0)}>
            本次不补这 {missing} 张
          </button>
        </aside>
      )}
      {previous.length > 0 && (
        <>
          <p>
            点「保留此图」复用上次的照片，未选的仍可从历史查看。
            {production ? '可以在下方调整本次顺序。' : '新旧照片一起按本次选择顺序提交。'}
          </p>
          {!production && <p>提交后会按编号读回沿用图。若无历史摘要且本页没读过原图，只能核对照片资料和可读性。</p>}
          <div class="photo-grid">
            {previous.map((photo, index) => {
              const retained = photos.find(entry => 'id' in entry && entry.id === photo.id)
              const order = orderOf(retained)
              return (
                <PhotoTile key={photo.id} task={task} photo={photo} caption={previousLabels[index]} order={order}>
                  <button
                    type="button"
                    aria-label={`${retained ? '移除' : '保留此图'} ${photoLabel(photo.name, previousLabels[index], order)}`}
                    aria-pressed={!!retained}
                    disabled={locked || (!retained && cannotRetain)}
                    onClick={() => (retained ? remove(retained) : add({ id: photo.id }))}
                  >
                    {retained ? '已保留 · 移除' : '保留此图'}
                  </button>
                </PhotoTile>
              )
            })}
          </div>
        </>
      )}
      <div class="local-file">
        <input
          ref={input}
          type="file"
          hidden
          accept="image/png,image/jpeg"
          aria-label="选择本机虚构图片"
          disabled={cannotPick}
          onChange={event => void selectFile(event.currentTarget)}
        />
        {fileSelection.reading ? (
          <>
            <button type="button" class="outline" onClick={fileSelection.cancel}>
              <X size={18} />
              取消读取
            </button>
            <span role="status">正在读取本机图片…</span>
          </>
        ) : (
          <button type="button" class="outline" disabled={cannotPick} onClick={() => input.current?.click()}>
            <FolderOpen size={18} />
            选择本机虚构图片
          </button>
        )}
        <CaptureButton task={task} selection={fileSelection} disabled={cannotPick} add={addNew} report={setError} />
      </div>
      <div class="sample-buttons">
        {samples.map(name => (
          <button
            key={name}
            type="button"
            aria-label={`添加虚构样例 ${name}`}
            disabled={locked || full || fresh.some(photo => selections.get(photo)?.sample === name)}
            onClick={() => choose(name)}
          >
            <ImagePlus size={18} />
            {name}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" class="field-error">
          {error}
        </p>
      )}
      {fresh.length > 0 && (
        <div class="photo-grid">
          {fresh.map((photo, index) => {
            const order = orderOf(photo)
            const caption = order ? freshSource : freshLabels[index]
            return (
              <PhotoTile key={selections.get(photo)?.key} task={task} photo={photo} caption={caption} order={order}>
                <button
                  type="button"
                  aria-label={`移除 ${photoLabel(photo.name, caption, order)}`}
                  disabled={locked}
                  onClick={() => remove(photo)}
                >
                  移除
                </button>
              </PhotoTile>
            )
          })}
        </div>
      )}
      {production && !!photos.length && (
        <>
          <h3>本次照片顺序</h3>
          <PhotoOrder photos={photos} previous={previous} move={locked ? undefined : move} />
        </>
      )}
    </section>
  )
}
