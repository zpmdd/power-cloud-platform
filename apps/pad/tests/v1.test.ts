/// <reference types="node" />
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { expect, it, vi } from 'vitest'
import { loadBoard, submitTask } from '../src/tasks'

// 独立随机端口和一次性虚构数据，测试不连接开发库。
const serve = `
import sqlite3, sys
sys.path.insert(0, "../../services/api")
from server import Handler, REGISTRY, ThreadingHTTPServer, initialize
with sqlite3.connect(sys.argv[1]) as db:
    initialize(db)
    for module in REGISTRY.values():
        module.initialize(db)
db.close()
with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as service:
    service.db_path = sys.argv[1]
    print(service.server_port, flush=True)
    service.serve_forever()
`

it('v1 实际服务支持 PAD 来源、派发、填报、冲突检测、退回重填和归档', async () => {
  const temp = await mkdtemp('node_modules/pad-v1-')
  const child = spawn('python3', ['-B', '-c', serve, temp + '/sample.sqlite'])
  const output = createInterface({ input: child.stdout })
  const stopped = once(child, 'exit')
  const http = globalThis.fetch
  try {
    const [port] = await Promise.race([
      once(output, 'line'),
      stopped.then(() => { throw new Error('临时 API 未能启动。' + child.stderr.read()) }),
    ])
    expect(port).toMatch(/^\d+$/)
    const host = 'http://127.0.0.1:' + port
    const origin = 'http://127.0.0.1:5180'
    const tasks = host + '/api/stations/S1/tasks'
    for (const from of [origin, 'http://localhost:5180']) {
      const preflight = await http(tasks, {
        method: 'OPTIONS',
        headers: { Origin: from, 'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type, X-Demo-Role' },
      })
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(from)
    }
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      expect(new URL(url).origin).toBe('http://127.0.0.1:8100')
      expect(init.headers).toMatchObject({ 'X-Demo-Role': 'operator' })
      const response = await http(host + new URL(url).pathname, {
        ...init, headers: { ...init.headers, Origin: origin },
      })
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin)
      return response
    })
    // 从测试夹具模拟后台派发、审核，PAD 只执行填报与重提。
    async function backOffice(path: string, body: object) {
      const result = await http(tasks + path, {
        method: 'POST', body: JSON.stringify(body),
        headers: { 'X-Demo-Role': path ? 'reviewer' : 'operator', 'Content-Type': 'application/json' },
      })
      expect(result.status).toBe(200)
      return result.json()
    }
    expect((await loadBoard()).tasks).toEqual([])
    await backOffice('', { planId: 'S1-P1' })
    const [assigned] = (await loadBoard()).tasks
    expect(assigned.status).toBe('assigned')
    const submitted = await submitTask(assigned, '虚构初检记录')
    await expect(submitTask(assigned, '旧版')).rejects.toThrow('任务版本已变更')
    const path = '/' + assigned.id + '/actions'
    await backOffice(path, { action: 'return', version: submitted.version, note: '补充设备编号' })
    const [returned] = (await loadBoard()).tasks
    expect(returned.history.at(-1)?.note).toBe('补充设备编号')
    const revised = await submitTask(returned, '虚构设备 A02 已记录')
    await backOffice(path, { action: 'archive', version: revised.version })
    const [archived] = (await loadBoard()).tasks
    expect(archived.status).toBe('archived')
    expect(archived.result).toBe('虚构设备 A02 已记录')
    expect(archived.history.map(event => event.action)).toEqual(['assign', 'submit', 'return', 'submit', 'archive'])
  } finally {
    vi.unstubAllGlobals()
    output.close()
    child.kill()
    await stopped
    await rm(temp, { recursive: true })
  }
})
