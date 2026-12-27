import { useMemo } from 'preact/hooks'
import {
  completionGroups,
  completionValues,
  type InspectionExecution,
  type InspectionItem,
  toSeconds,
} from './inspection'

interface Props {
  items: InspectionItem[]
  value?: InspectionExecution
  onChange?: (value: InspectionExecution) => void
  locked?: boolean
  error?: string
}

const times = [
  ['start', '实际开始时间'],
  ['end', '实际结束时间'],
] as const

export function ExecutionFields({ items, value, onChange, locked, error }: Props) {
  const groups = useMemo(() => completionGroups(items), [items])
  const choices = completionValues(value)

  function choose(itemId: string, option: string) {
    if (option) choices.set(itemId, option === 'true')
    else choices.delete(itemId)
    const objectCompletion = Array.from(choices, ([itemId, completed]) => ({ itemId, completed }))
    onChange?.({ ...value, objectCompletion })
  }

  return (
    <section class="inspection-execution">
      <h3>实际执行时间（北京时间{onChange && '，选填'}）</h3>
      <div class="actual-times">
        {times.map(([key, label]) => {
          const time = value?.[key]
          return onChange ? (
            <label key={key}>
              {label}
              <input
                type="datetime-local"
                step="1"
                disabled={locked}
                value={time ?? ''}
                onInput={event => onChange({ ...value, [key]: event.currentTarget.value })}
              />
            </label>
          ) : (
            <div key={key}>
              {label}
              <strong>{typeof time === 'string' && time ? toSeconds(time).replace('T', ' ') : '未登记'}</strong>
            </div>
          )
        })}
      </div>
      {error && (
        <p role="alert" class="field-error">
          {error}
        </p>
      )}
      {groups.length > 0 && (
        <>
          <h3>子对象完成状态{onChange && '（选填）'}</h3>
          {onChange && <p>按本次实际情况登记，填完答案不会自动标为已完成。</p>}
          {groups.map(({ itemId, label, standard }) => {
            const completed = choices.get(itemId)
            return (
              <div class="object-status" key={itemId}>
                <div>
                  {label}
                  <small>{standard}</small>
                </div>
                {onChange ? (
                  <select
                    aria-label={`${standard} · ${label} 完成状态`}
                    disabled={locked}
                    value={completed === undefined ? '' : String(completed)}
                    onChange={event => choose(itemId, event.currentTarget.value)}
                  >
                    <option value="">未登记</option>
                    <option value="true">已完成</option>
                    <option value="false">未完成</option>
                  </select>
                ) : (
                  <strong>{completed === undefined ? '未登记' : completed ? '已完成' : '未完成'}</strong>
                )}
              </div>
            )
          })}
        </>
      )}
    </section>
  )
}
