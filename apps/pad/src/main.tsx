import { render } from 'preact'
import { PadRoot } from './PadRoot'
import './styles.css'

const root = document.getElementById('app')
if (!root) throw new Error('未找到现场巡检页面容器。')
render(<PadRoot />, root)
