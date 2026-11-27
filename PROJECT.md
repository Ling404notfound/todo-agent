# TaskFlow · AI 任务工作台

TaskFlow 是一个本地个人任务工作台。通过界面可以管理任务和子任务，也可以通过 TaskFlow AI 用中文创建、查询、更新、完成或删除任务。手动操作和聊天共享同一份任务数据。

原始编程题、运行指南和提交要求见官方文档。[题面](README.md) · [原始开发指南](GETTING_STARTED.md) · [仓库内 AI 协作要求](AGENTS.md) · [提交模板](SUBMIT.md)

## 本地启动

需要 Node.js **24.12 或更高版本**及 npm。从项目根目录运行：

```sh
npm ci
npm run dev
```

打开 [TaskFlow 本地工作台](http://127.0.0.1:3000/)。服务仅监听本机回环地址。若默认端口已被占用，在启动前设置 `PORT`。例如在 PowerShell 运行：

```powershell
$env:PORT = "3001"
npm run dev
```

开发模式启动时构建前端，并监听服务端文件变化。前端源码修改后执行 `npm run build` 并刷新浏览器。要运行已有构建，先执行 `npm run build`，再执行 `npm start`。

### 配置 DeepSeek

1. 将 [.env.example](.env.example) 复制为 `.env`，填写自己的 `DEEPSEEK_API_KEY`。
2. `DEEPSEEK_MODEL` 默认使用 `deepseek-flash`。需要调整任务日期的时区时，设置 `TASK_TIME_ZONE` 为 IANA 时区名称，默认是 `Asia/Shanghai`。
3. 重启服务。通过聊天发出的实际模型请求可能产生费用。

未配置密钥时，工作台的创建、编辑、筛选、完成、删除和子任务功能仍可使用。聊天面板会提示助手不可用并保留草稿。密钥保存在被 Git 忽略的本地 `.env` 中。

## 功能与核对方式

| 官方要求或实现范围         | 实现位置                                                             | 验收依据                                                                                                      |
| -------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 中文创建、查询、完成和删除 | [Agent 工具调度](server/agent.ts)                                    | [官方六轮场景及真实任务状态断言](server/agent.test.ts)                                                        |
| 刷新或重启后可查到任务     | [文件存储](server/task-store.ts)                                     | [应用重新打开持久化任务的回归](server/agent.test.ts)                                                          |
| 查询当天到期               | [日期计算](server/task-date.ts)、[Agent 筛选](server/agent.ts)       | [固定时钟与到期测试](server/task-date.test.ts)、[日期筛选回归](server/agent.p2.test.ts)                       |
| 创建并管理子任务           | [任务存储](server/task-store.ts)、[工作台](src/TaskWorkbench.tsx)    | [父子关系、状态独立和删除确认测试](server/task-store.p2.test.ts)                                              |
| 清单展示优化               | [清单格式化](server/task-format.ts)、[工作台](src/TaskWorkbench.tsx) | [分组、进度、筛选和编号测试](server/task-format.test.ts)                                                      |
| 优先级与工作量             | [共享任务 Schema](shared/task.ts)、[任务 API](server/tasks.ts)       | [字段设置、显式清除和筛选测试](server/agent.p2.test.ts)                                                       |
| 自选优化                   | [聊天卡片](src/ChatHistory.tsx)、[任务视图](src/task-view.ts)        | [同名候选、过期确认、手动和聊天共享数据测试](server/agent.p3.test.ts)、[客户端测试](server/task-view.test.ts) |

工作台支持改名、重新开启、逾期与未来七天筛选。子任务和父任务分别计数、各自保存完成状态。父任务下还有子任务时，删除前需选择全部删除、保留子任务或取消。聊天回复可以展示服务端生成的清单、执行结果、歧义候选和删除确认。

| 交付要求                                       | 对应位置与核对方式                                                                                  |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 使用 Node.js 24.12 以上，能够按官方方式启动    | [运行指南](GETTING_STARTED.md)和 [npm 脚本](package.json)；从干净目录执行 `npm ci` 和 `npm run dev` |
| 提供公开仓库链接及仓库内提交说明，演示视频可选 | [官方题面](README.md)的提交章节和[提交模板](SUBMIT.md)；由申请人按题面投递                          |
| 遵守仓库内 AI 协作要求                         | [仓库规则](AGENTS.md)要求保留提交模板；`SUBMIT.md` 由申请人亲自填写                                 |

### 中文示例

- 「帮我记一下本周五交实验报告，优先级高，工作量中等。」
- 「建一个旅行准备任务，加两个子任务：订车票、整理行李。」
- 「旅行准备里的订车票已经完成。」
- 「今天有哪些任务到期？」或「列出高优先级的未完成任务。」
- 「把交实验报告的截止日期清掉。」或「重新开启整理行李。」
- 「把旅行准备删掉。」看到确认卡片后，可以选择如何处理子任务。

## 页面截图

截图取自本地运行页面，使用隔离的测试任务。

- [完整桌面工作台](docs/screenshots/desktop.png)
- [带日期、优先级和子任务的清单](docs/screenshots/tasks.png)
- [AI 自然语言操作与结构化结果](docs/screenshots/assistant.png)
- [歧义澄清或删除确认](docs/screenshots/confirmation.png)
- [移动端界面](docs/screenshots/mobile.png)

## 架构与数据流

React 通过同源 HTTP 接口调用 Express。两条入口使用同一个任务存储实例。工具调用中，模型负责识别意图和提出参数，程序负责校验与操作任务，回复中的执行状态来自存储结果。

```mermaid
flowchart LR
    UI["React 工作台"]
    Tasks["任务 HTTP API"]
    Chat["聊天 HTTP API"]
    Agent["Agent 工具调度"]
    DS["DeepSeek"]
    Store["本地任务存储"]
    JSON["data/tasks.json"]
    UI -->|"手动操作或刷新"| Tasks
    UI -->|"对话与选择"| Chat
    Chat --> Agent
    Agent <-->|"结构化工具调用"| DS
    Tasks --> Store
    Agent -->|"校验后读写"| Store
    Store --> JSON
    Chat -->|"回复与结构化结果"| UI
```

- 任务、日期和关系规则由服务端校验。日期根据任务时区计算，模糊日期需要补充信息。
- 任务以 JSON 保存在 `data/tasks.json`。写入先生成临时文件，再替换正式文件。文件或关系数据损坏时，服务报告失败并保留原文件，便于人工恢复。
- 父任务删除确认绑定目标与当时的子任务范围。确认是一次性的，最长有效 10 分钟。数据变化或服务重启后需重新确认。
- Agent 沿用工具轮次上限，并使用 **30 秒整轮预算**和 **12 秒单次请求上限**。单次请求同时受剩余预算约束。超时后已成功的操作保留，回复会说明已完成的部分。
- 聊天 API 保留兼容的 `reply`，结构化 `events` 为可选字段。任务接口的请求、返回与错误状态见 [OpenAPI 契约](server/openapi.yaml)。

## 工程检查

在项目根目录运行：

```sh
npm test
npm run typecheck
npm run lint
npm run fmt:check
npm run build
```

自动化测试使用隔离临时数据，模型行为由测试替身提供。真实模型、浏览器和干净环境复现属于独立的交付验收。官方保护文件的原始格式差异保留，运行全仓格式检查时可能看到 `AGENTS.md` 和 `SUBMIT.md` 的报告。

## 已知限制

- 单个服务进程使用本地 JSON 存储。多实例共享文件、多用户隔离和跨设备同步不在范围内。
- 任务可跨刷新和重启保留。聊天历史在页面中保存，删除确认和候选选择依赖当前服务进程。
- 自然语言判断取决于模型。模糊任务名称或日期需要澄清。一个请求中的多项写入可能只成功一部分，重试前应先核对清单。
- 提交材料以官方题面为准，`SUBMIT.md` 由申请人亲自填写。
