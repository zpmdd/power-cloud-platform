import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { STATION, type Station } from './tasks'
import './station.css'

export interface StationSwitch {
  current: string
  choices: Station[]
  disabled: boolean
  hasDrafts: () => boolean
  onPick: (id: string) => void
}

// 下拉框的值只是查找条件，只有本次清单中的站点可选。失去试建站权限时可以主动回到一站重新核对。
export function StationPicker({ sites }: { sites: StationSwitch }) {
  const { current, choices, disabled, hasDrafts, onPick } = sites
  const [pending, setPending] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const active = choices.find(site => site.id === current)
  const options = active ? choices : [{ id: STATION, name: '一站' }]
  const target = options.find(site => site.id === pending)
  const open = !!target && !disabled
  useLayoutEffect(() => {
    if (!open) {
      setPending('')
      return
    }
    const modal = dialog.current
    modal?.showModal()
    return () => modal?.close()
  }, [open])

  function select(id: string) {
    if (disabled || current === id || !options.some(site => site.id === id)) return
    if (hasDrafts()) setPending(id)
    else onPick(id)
  }
  return (
    <>
      {active ? (
        <select
          aria-label="作业站点"
          title={`${active.name} · ${current}`}
          value={current}
          disabled={disabled}
          onChange={event => {
            const next = event.currentTarget.value
            event.currentTarget.value = current
            select(next)
          }}
        >
          {choices.map(site => (
            <option key={site.id} value={site.id}>
              {site.name} · {site.id}
            </option>
          ))}
        </select>
      ) : (
        <button type="button" class="back-to-first" disabled={disabled} onClick={() => select(STATION)}>
          返回一站
        </button>
      )}
      {open && (
        <dialog class="station-confirm" ref={dialog} aria-labelledby="station-title" onCancel={() => setPending('')}>
          <h2 id="station-title">本站还有未提交或待核对的草稿</h2>
          <p>
            切换到{' '}
            <strong>
              {target.name} · {target.id}
            </strong>{' '}
            后，请回原站继续处理。新选照片和仅暂存本页的内容会在刷新网页或关闭页面后丢失。
          </p>
          <div>
            <button type="button" class="outline" onClick={() => setPending('')}>
              留在本站
            </button>
            <button type="button" class="primary" onClick={() => onPick(target.id)}>
              确认切站
            </button>
          </div>
        </dialog>
      )}
    </>
  )
}
