import { Camera, Check } from 'lucide-preact'
import { useId, useRef } from 'preact/hooks'
import { type Answer, answerError, type InspectionItem, inputLabels, type PhotoItems } from './inspection'
import './inspection.css'

interface AnswersProps {
  items: InspectionItem[]
  answers: Answer[]
  photoItems?: PhotoItems
}

function display(value?: Answer['value']) {
  return (Array.isArray(value) ? value.join('、') : value) || '未填写'
}

function ResultPhotos({ item, links }: { item: InspectionItem; links?: PhotoItems }) {
  if (!Array.isArray(links)) return null
  const numbers = links.flatMap((id, index) => (id === item.id ? [index + 1] : []))
  return numbers.length ? <small class="item-photos">对应第 {numbers.join('、')} 张照片</small> : null
}

export function AnswerSummary({ items, answers, photoItems }: AnswersProps) {
  const byId = new Map(answers.map(entry => [entry.itemId, entry.value]))
  return (
    <dl class="answer-summary">
      {items.map(item => (
        <div key={item.id}>
          <dt>
            {item.target} · {item.name}
          </dt>
          <dd>
            {display(byId.get(item.id))}
            <ResultPhotos item={item} links={photoItems} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

interface PhotoItemProps {
  items: InspectionItem[]
  names: string[]
  photoItems: PhotoItems
  locked: boolean
  onChange: (links: PhotoItems) => void
}

export function PhotoItemFields({ items, names, photoItems, locked, onChange }: PhotoItemProps) {
  return (
    <fieldset class="photo-items" disabled={locked}>
      <legend>照片对应项目（选填）</legend>
      {names.map((name, index) => (
        <label key={index}>
          第 {index + 1} 张 · {name}
          <select
            value={photoItems[index] ?? ''}
            onChange={event => {
              const links = [...photoItems]
              links[index] = event.currentTarget.value || null
              onChange(links)
            }}
          >
            <option value="">整次巡检</option>
            {items.map((item, i) => (
              <option key={item.id} value={item.id}>
                {i + 1}. {item.standardName} · {item.target} · {item.name}
              </option>
            ))}
          </select>
        </label>
      ))}
    </fieldset>
  )
}

interface InputProps {
  item: InspectionItem
  value?: Answer['value']
  change: (value: Answer['value']) => void
}

function ItemInput({ item, value, change }: InputProps) {
  const id = useId()
  const multi = item.inputType === 'multiChoice'
  if (multi || item.inputType === 'choice') {
    const selected = Array.isArray(value) ? value : []
    return (
      <div class="options">
        {item.options.map(option => (
          <label key={option}>
            <input
              type={multi ? 'checkbox' : 'radio'}
              name={id}
              value={option}
              checked={multi ? selected.includes(option) : value === option}
              onChange={event => {
                if (!multi) change(option)
                else if (event.currentTarget.checked) change([...selected, option])
                else change(selected.filter(entry => entry !== option))
              }}
            />
            {option}
          </label>
        ))}
      </div>
    )
  }

  const text = typeof value === 'string' ? value : ''
  const placeholder = item.example ? `示例：${item.example}` : `请填写${item.name}`
  if (item.inputType === 'number') {
    return (
      <div class="number-field">
        <input
          type="text"
          aria-label={item.name}
          inputMode="decimal"
          autoComplete="off"
          value={text}
          placeholder={placeholder}
          onInput={event => change(event.currentTarget.value)}
        />
        <button
          type="button"
          aria-label={`${item.name}切换正负号`}
          onClick={() => change(text.startsWith('-') ? text.slice(1) : `-${text}`)}
        >
          ±
        </button>
      </div>
    )
  }
  return (
    <div class="text-field">
      <textarea
        aria-label={item.name}
        rows={2}
        placeholder={placeholder}
        value={text}
        onInput={event => change(event.currentTarget.value)}
      />
      <small>{[...text.trim()].length} / 300</small>
    </div>
  )
}

interface FieldsProps {
  fields: ReturnType<typeof inspectFields>
  photoItems?: PhotoItems
  locked: boolean
  onChange?: (answers: Answer[]) => void
}

export function inspectFields(items: InspectionItem[], answers: Answer[]) {
  const values = new Map(answers.map(answer => [answer.itemId, answer.value]))
  return items.map(item => {
    const value = values.get(item.id)
    return { item, value, error: answerError(item, value) }
  })
}

export function InspectionFields({ fields, locked, photoItems, onChange }: FieldsProps) {
  const region = useRef<HTMLElement>(null)
  const remaining = fields.filter(field => field.error).length
  const completed = fields.length - remaining
  const title = onChange ? '巡检项目' : '逐项结果'

  function replaceValue(itemId: string, value: Answer['value']) {
    if (locked) return
    const entries: Answer[] = []
    for (const field of fields) {
      const next = field.item.id === itemId ? value : field.value
      if (next !== undefined) entries.push({ itemId: field.item.id, value: next })
    }
    onChange?.(entries)
  }

  function focusFirstPending() {
    const item = region.current?.querySelector<HTMLElement>('.pending')
    item?.scrollIntoView({ block: 'center', behavior: 'instant' })
    item?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true })
  }

  return (
    <section ref={region} class="checklist" aria-label={title}>
      <div class="checklist-title">
        <h3>
          {title}{' '}
          <small>
            {completed} / {fields.length}
          </small>
        </h3>
        {onChange && remaining > 0 && !locked && (
          <button type="button" onClick={focusFirstPending}>
            定位待填项
          </button>
        )}
      </div>
      <progress aria-label="巡检项目完成进度" max={fields.length} value={completed} />
      {fields.map(({ item, value, error }, index) => (
        <fieldset key={item.id} disabled={locked} class={error ? 'pending' : 'filled'}>
          <legend>
            <span class="index">{error ? index + 1 : <Check size={16} />}</span>
            {item.name}
            <small>
              {inputLabels[item.inputType]}
              {onChange && ' · 必填'}
            </small>
            {item.photoMark === true && (
              <small class="photo-mark">
                <Camera size={16} aria-hidden="true" />
                照片选填
              </small>
            )}
          </legend>
          <p class="standard-source">
            {item.standardName} · 第 {item.standardVersion} 版
          </p>
          <dl class="criteria">
            <dt>巡检对象</dt>
            <dd>{item.target}</dd>
            <dt>巡视标准</dt>
            <dd>{item.standard}</dd>
            <dt>检查方法</dt>
            <dd>{item.method}</dd>
          </dl>
          {onChange ? (
            <ItemInput item={item} value={value} change={next => replaceValue(item.id, next)} />
          ) : (
            <p class="reading">{display(value)}</p>
          )}
          <ResultPhotos item={item} links={photoItems} />
          {onChange && value !== undefined && error && (
            <p class="field-error" role="alert">
              {error}
            </p>
          )}
        </fieldset>
      ))}
    </section>
  )
}
