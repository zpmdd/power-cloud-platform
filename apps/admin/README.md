# 电力云平台管理后台

面向电站运维人员的本机工作台。所有站点、设备和业务数据均为虚构样例。

## 本机启动

使用 Node.js 22 或更高版本和 npm。先在仓库根目录运行 `python3 services/api/server.py`，再在本目录运行以下命令。

```sh
npm ci
npm run dev
```

打开 [管理后台](http://127.0.0.1:3100)。首页进入月度对账。前端默认直连 `http://127.0.0.1:8100/api`。如需更换本机 API，在开发或构建前设置 `NEXT_PUBLIC_API_BASE`，保留 `/api` 前缀。

浏览器保存主题、布局、字体和工作台标签。当前角色、站点、月份与所选巡检任务只在当前标签页会话中保留。用右上角角色菜单切换运行员、审核员或管理者。请求头 `X-Demo-Role` 只用于本机模拟，不能用于身份认证。前端按接口返回的授权列表展示站点。

## 业务操作

- 在月度对账或生产日报选择站点和月份。示例覆盖 2026 年 10 至 12 月，默认 11 月。运行员可选择一天，填写新发电量和原因后保存。按东八区业务日期显示，单位为整数 kWh。日均计划按月计划除以自然月天数计算。对账差额为日报合计减月报实绩，计划差额为实绩减月计划。可查阅修订记录并导出当月所有日报。
- 从巡检方案生成任务。运行员填报后，审核员可注明原因退回。运行员补充并重新提交，审核员确认归档。处理记录保留每步操作、角色、时间和备注。遇到版本冲突，先重新加载核对最新记录。
- 管理者可查看两个站点并切换设备台账，按名称、设备编号、类型或状态筛选，查看详情及下载虚构附件。运行员和审核员只能访问第一站。管理者只读。

## 验证

| 命令 | 用途 |
| --- | --- |
| `npm run check` | Biome 与 TypeScript |
| `npm test` | 对账、读数、状态、标签与偏好单元测试 |
| `npm run test:api` | 使用 Python 3.9 以上版本启动独立临时库和随机端口，验证后台客户端、真实 API、CSV 和附件 |
| `npm run build` | Next.js 生产构建 |
| `npm start` | 在 3100 端口启动构建产物，先停止同端口的开发服务 |

## 开源许可

工作台基于 Studio Admin 中文版适配，包含侧栏、标签管理、偏好设置、主题和 UI 组件。原作者 Mohammed Arham Khan 的 [MIT 许可](LICENSE.studio-admin) 随源码保留。字体由 npm 包本地提供。许可文件包括 [Geist](public/licenses/geist.txt)、[Noto Sans SC 和 Noto Serif SC](public/licenses/noto-sans-and-serif-sc.txt)、[霞鹜文楷屏幕版](public/licenses/lxgw-wenkai-screen.txt) 和 [文楷 Webfont 包](public/licenses/lxgw-wenkai-webfont.txt)。
