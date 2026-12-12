import type { Answer, InspectionItem } from '../src/inspection'

// 四种录入方式的虚构标准快照，项目键与显示顺序无关。
const base = {
  standardId: 'sample',
  standardVersion: 2,
  standardName: '图卡核对（虚构）',
  target: '设备示意图',
  standard: '对照虚构图例填写',
  method: '摘录卡片文字',
  example: '',
}

export const items: InspectionItem[] = [
  { ...base, id: 'card:state', name: '编号核对', inputType: 'choice', options: ['相符', '待核'] },
  { ...base, id: 'card:labels', name: '可见字段', inputType: 'multiChoice', options: ['编号', '型号', '名称'] },
  { ...base, id: 'offset', name: '标记偏移', inputType: 'number', options: [] },
  { ...base, id: 'remark', name: '图例摘录', inputType: 'text', options: [] },
]

export const answers: Answer[] = [
  { itemId: 'card:state', value: '相符' },
  { itemId: 'card:labels', value: ['编号', '型号'] },
  { itemId: 'offset', value: '-0.120000' },
  { itemId: 'remark', value: '蓝色图例' },
]
