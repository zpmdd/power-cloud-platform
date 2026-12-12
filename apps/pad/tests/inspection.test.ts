import { expect, it } from 'vitest'
import { answerError, sameAnswers, submissionAnswers, validDraftAnswers, validItems } from '../src/inspection'
import { answers, items } from './samples'

it('按不透明项目键和方案顺序组装结果，保留十进制精度，多选按快照顺序排列', () => {
  const unordered = [
    { ...answers[3], value: ' 蓝色图例  ' },
    answers[0],
    answers[2],
    { ...answers[1], value: ['型号', '编号'] },
  ]
  expect(submissionAnswers(items, unordered)).toEqual(answers)
  expect(sameAnswers(items, answers, unordered)).toBe(true)
  expect(sameAnswers(items, answers, [...answers.slice(0, 3), { ...answers[3], value: '其他' }])).toBe(false)
  expect(submissionAnswers([], [])).toEqual([])
})

it('草稿允许尚未完成，提交时拒绝缺项、重复、未知键和类型或选项异常', () => {
  expect(validItems(items)).toBe(true)
  expect(validItems([...items, items[0]])).toBe(false)
  expect(validDraftAnswers(items, [{ itemId: 'offset', value: '-' }])).toBe(true)
  for (const updated of [
    [],
    answers.slice(1),
    [...answers, answers[1]],
    [...answers, { itemId: 'unknown', value: '无' }],
    [{ ...answers[0], value: '不存在' }, ...answers.slice(1)],
    [{ ...answers[0], value: ['相符'] }, ...answers.slice(1)],
    [answers[0], { ...answers[1], value: [] }, ...answers.slice(2)],
    [answers[0], { ...answers[1], value: ['编号', '编号'] }, ...answers.slice(2)],
    [answers[0], { ...answers[1], value: ['错误选项'] }, ...answers.slice(2)],
  ])
    expect(() => submissionAnswers(items, updated)).toThrow()
})

it('文本去两端空白后 1 到 300 个字符，数字接受负号、12 位整数及 6 位小数', () => {
  for (const value of ['0', '-0.120000', '123456789012', '-123456789012.123456']) {
    expect(answerError(items[2], value)).toBe('')
  }
  for (const value of ['', ' ', '.2', '2.', '+1', '1e3', 'Infinity', '1234567890123', '0.1234567']) {
    expect(answerError(items[2], value)).not.toBe('')
  }
  expect(answerError(items[3], `  ${'字'.repeat(300)}  `)).toBe('')
  expect(answerError(items[3], '字'.repeat(301))).not.toBe('')
  expect(answerError(items[3], ' \n ')).not.toBe('')
})
