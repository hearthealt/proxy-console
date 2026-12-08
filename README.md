# 模型驿站

Vue 3 + Naive UI 管理页，支持 WorkBuddy、OpenRouter、智谱 / Z.ai、豆包桌面版、Cloudflare Workers AI 渠道、API Key、用量统计和请求记录。

模型检测支持单个或批量测试；在线调试可选择密钥、渠道和模型。设置中提供加密备份、恢复预览、自动备份、密码修改与会话撤销。

顶部「渠道接入」按渠道列出凭据来源、必填项和模型获取方式。新增或编辑渠道时可点击「凭据与模型」，在新标签页查看对应说明。

页面内的「使用文档」可选择服务地址、渠道和模型，复制 cURL、PowerShell、Python、JavaScript 示例，并切换流式响应。可直接访问 `/#docs`。文档不会保存或填入真实密钥。

自动刷新每 15 秒静默更新数据，不显示加载动画或错误提示；编辑表单、查看明细或操作控件时暂停。手动刷新保留加载与错误反馈。

表格每列只展示一种数据，数据列按容器宽度伸缩，勾选和操作列保持紧凑；放不下所选列时只在表格内横向滚动。API Keys 和用量排行可通过「显示列」选择额外字段，窄屏仍使用卡片。悬停或点击日配额进度可查看日/月用量，进度取已配置的日限额中占用比例最高的一项。用量趋势将成功、失败和客户端断开分别绘制；聚焦图表后可用方向键查看各时间段。

请求详情记录输入、输出、推理、缓存读写、音频、预测 Token、费用、结束原因和参数元数据。字段仅按上游实际返回记录，未提供的值不按零展示，旧记录不能补算。`client_disconnected`（499）表示结束标记前客户端断开；正常收到 `[DONE]` 后关闭不会归为此错误。

本目录可独立部署。已导入的凭据、模型和代理配置保存在 `data/state.json`，运行时不读取父目录；不要删除或公开数据目录。

## 运行

要求 Node.js 22.13+（22.x）或 23.4+，建议使用 Node.js LTS。首次安装和构建：

```powershell
npm ci
npm run build
npm start
```

页面和接口共用 `http://127.0.0.1:8790`。首次访问在本机输入服务终端显示的一次性初始化码，并设置管理密码。初始化码不通过接口返回，初始化成功后立即失效；已设置密码的实例继续正常登录。部署反向代理时，建议禁止对外访问 `/api/setup`。监听地址和端口可在 `.env` 中配置，示例见 `.env.example`。

「请求记录」默认显示「访问 IP」。当前记录的是与网关直接建立连接的地址；使用同机反向代理时通常显示 `127.0.0.1`。网关目前不读取 `X-Forwarded-For` 等转发头，仅修改反向代理配置不会改变记录值。

管理员登录默认保留 7 天，重启服务后只要使用同一个数据目录，未过期的会话仍有效。「设置 → 账号」可查看到期时间和撤销会话。在 `.env` 中设置 `ADMIN_SESSION_TTL_HOURS`（1–720 小时），重启后对新登录生效；有效期不会随操作延长。升级后原先只存在内存中的登录状态需要重新登录一次。

日常启动只需 `npm start`。修改后端代码后需自行重启服务。`npm run build` 会清空目标目录，适用于本地或停机环境；运行中的服务请用 `npm run deploy:frontend` 更新前端。发布脚本先在独立目录构建，再切换 `dist/index.html`，已打开页面仍可加载旧资源。新发布流程会在后续发布时清理已退役满 7 天的版本；切换到新流程前的 `dist/assets` 不会自动删除。

## 客户端地址

| 用途 | Base URL |
| --- | --- |
| 统一入口 | `http://127.0.0.1:8790/v1` |
| WorkBuddy | `http://127.0.0.1:8790/p/workbuddy/v1` |
| OpenRouter | `http://127.0.0.1:8790/p/openrouter/v1` |
| 智谱 / Z.ai | `http://127.0.0.1:8790/p/zai/v1` |
| 豆包桌面版 | `http://127.0.0.1:8790/p/doubao/v1` |
| Cloudflare Workers AI | `http://127.0.0.1:8790/p/cloudflare/v1` |

渠道的「地址标识」可编辑。同类型新增渠道自动使用 `workbuddy-2`、`openrouter-2` 等标识；以页面复制的地址为准。旧 UUID 地址继续兼容，内部 ID 不变。

客户端使用页面生成的 API Key，不能使用管理密码或上游凭据。渠道权限、启停、过期时间、请求配额和限流对所有地址生效。短地址用于 API 调用，不能作为管理页面打开。

请求接口为 `POST /v1/chat/completions`，模型接口为 `GET /v1/models`；渠道地址后追加相同的接口路径。统一入口遇到相同模型时按优先级选择渠道，数值越小越优先。

在「渠道 → 路由预览」可选择 API Key、模型和请求入口，查看当前配置下的首选、候补及排除原因。预览只读取已加载的配置和冷却状态，不发上游请求、不扣额度；实时限额和最终切换以实际请求为准。

在「渠道 → 状态筛选 → 待处理」可集中查看启用渠道的熔断冷却、凭据续期失败和已知额度偏低（剩余不超过 20%）。点击「待处理原因」查看依据；智谱 Coding Plan 积分为本站估算，Cloudflare 已跨重置时间的旧额度不再告警。

停用渠道前会显示它的独立入口，以及当前有效 API Key 在统一入口 `/v1` 中对各模型的候补情况：无候补、候补均冷却或有候补。候补须启用、已获该密钥授权且配置相同对外模型 ID；预览不检测配额或上游状态，取消不会保存。


## 智谱 / Z.ai 渠道

在「渠道管理 → 添加渠道」选择「智谱 / Z.ai」，按 API Key 来源选择国内智谱或国际 Z.ai 的开放平台 / Coding Plan，填写上游 Key。先保存 API Key，再编辑渠道，在「模型」中点击「获取模型」。此操作只向所选上游请求 `GET /models`；如果上游返回列表，可勾选添加，不覆盖已有映射。国内 Coding Plan 仅显示上游目录中同时列于[官方套餐模型说明](https://docs.bigmodel.cn/cn/coding-plan/overview)的模型，不把通用目录的其他模型当成套餐权益。若入口不支持查询，可在「模型」中手动填写（参见[智谱模型概览](https://docs.bigmodel.cn/cn/guide/start/model-overview)）。保存并启用后，可在「模型检测」中验证账号是否可用；客户端仍需使用后台签发且已授权该渠道的代理 Key。

Coding Plan 仅在套餐允许该用途时使用；此渠道不读取 ZCode 登录状态或 `.zcode` 目录。

## Codex 和 Claude Code

| 客户端 | Base URL（默认端口） | 请求端点 |
| --- | --- | --- |
| Codex | `http://127.0.0.1:8790/v1` | `POST /v1/responses` |
| Claude Code | `http://127.0.0.1:8790`（不加 `/v1`） | `POST /v1/messages`、`POST /v1/messages/count_tokens` |

指定渠道时在 Base URL 中加 `/p/<地址标识>`：例如 Codex 用 `/p/workbuddy/v1`，Claude Code 用 `/p/workbuddy`。模型填写页面列出的**模型 ID**，密钥使用管理页生成的**客户端 API Key**，不要填上游账号凭据。

Codex `~/.codex/config.toml`（顶层配置放在第一个 `[表名]` 之前）：

```toml
model = "你的模型ID"
model_provider = "model_station"
web_search = "disabled"

[model_providers.model_station]
name = "模型驿站"
base_url = "http://127.0.0.1:8790/v1"
env_key = "MODEL_STATION_API_KEY"
wire_api = "responses"
supports_websockets = false
```

PowerShell：

```powershell
# Codex（在同一个 PowerShell 里启动）
$env:MODEL_STATION_API_KEY = '你的客户端密钥'
codex

# Claude Code
$env:ANTHROPIC_BASE_URL = 'http://127.0.0.1:8790'
$env:ANTHROPIC_AUTH_TOKEN = '你的客户端密钥'
$env:ANTHROPIC_MODEL = '你的模型ID'
claude
```

两个端点都支持流式和非流式文本、函数工具和工具结果；Responses 支持命名空间和以文本为输入的自定义工具；Messages 支持 Claude Code 会话中的系统文本和客户端工具增减。工具能否正常执行取决于上游模型是否支持工具调用。暂不支持图像、上游托管工具或服务端会话续接。`count_tokens` 是本地估算，不访问上游、不扣配额，也不作为计费用量。

Codex 声明可选的 `web_search` 时，代理会忽略它并继续处理文本和本地工具，不会实际联网搜索。显式要求运行托管 `web_search` 的请求仍会返回错误。

Claude Code 请求被 WorkBuddy 以 HTTP 400 拒绝且尚未开始输出时，代理会对符合条件的请求最多兼容重试一次：将偏高的输出上限降到 2048，或把会话内系统文本合并到开头；如果上游给出了可识别的原因，则按类别调整。请求记录保存协议、固定诊断类别、响应格式、可识别的业务错误码，以及 Claude 请求在 WorkBuddy 被拒绝时的长度、角色计数和工具数量，不保存上游错误原文或请求内容。这类参数错误不会使整个渠道进入冷却。

如果仍返回 405，检查是否把完整接口路径填成了 Base URL、是否从反向代理发起了重定向，以及运行的是否是新版服务。

## Cloudflare Workers AI

想避免按量费用，请确认 Cloudflare 账号使用 Workers Free。官方免费额度每天 10,000 Neurons，00:00 UTC 重置；Workers Paid 的额度外使用可能计费，代理不检测套餐，也不替账号升级。[Cloudflare 免费额度规则](https://developers.cloudflare.com/workers-ai/platform/pricing/)

获取的模型目录不等于免费清单。Workers Free 可先试 `@cf/zai-org/glm-4.7-flash`，跳过官方详情页标注「Paid access required」的模型。

在 Cloudflare 控制台「Workers AI → Use REST API」创建 Workers AI API Token，并从「Get Account ID」复制同账号的 Account ID。手动创建时仅向目标账号授予 Workers AI Read、Edit 两项权限。在本站新建 Cloudflare Workers AI 渠道，填写这两项后保存；再进「编辑渠道 → 模型 → 获取模型」，导入所选文本生成模型，保存并启用。给客户端密钥授权此渠道后，可在「模型检测」验证。默认不自动切换到其他渠道；如只想调用 Cloudflare，请使用专属 Base URL 和只授权给这个渠道的密钥。

## 豆包桌面版渠道

豆包桌面版渠道使用获准用于此接入的桌面会话 Cookie，管理接口不回显原文。模型别名为 `doubao-free`，入口为 `/p/doubao/v1`。本站未验证该类会话凭据的官方第三方签发入口；正式 API 请使用[火山方舟](https://docs.volcengine.com/docs/ark/api-key)，方舟 API Key 和模型 ID 不适用于此桌面版渠道。

当前仅转发纯文本对话，不支持图片、文件、工具调用或多模态内容。对话历史会合并为一个提示词发送；不需要时关闭深度思考。上游风控、登录失效或提示 Cookie 无效时，请重新登录桌面版并更新 Cookie。

## 数据与目录

- `server/providers/workbuddy/`：WorkBuddy 配置、请求头、Token 续期和转发。
- `server/providers/openrouter/`：OpenRouter 配置、免费模型目录和自动切换。
- `server/providers/zai/`：智谱 / Z.ai 官方接口配置和转发。
- `server/providers/doubao/`：豆包桌面版文本对话与事件流转发。
- `server/providers/cloudflare/`：Workers AI 凭据校验、文本模型目录和 OpenAI 兼容转发。
- `src/providers/`：各渠道独立的配置表单。
- `data/state.json`：管理密码哈希、渠道凭据、客户端密钥哈希及权限。
- `data/usage.sqlite`：请求记录、累计计数、周期配额和模型检测结果；配置与用量分开保存，转发请求不重写配置文件。
- 请求历史默认保留 90 天，可在启动前设置 `USAGE_RETENTION_DAYS`（1–3650）。统计查询和过期清理在后台线程执行；清理包括鉴权失败日志，不影响累计计数、配额和模型检测结果。如需长期留存，先导出 CSV 或调整保留天数再启动。
- `data/usage.ndjson`：历史日志在新版本正常启动时自动迁入 SQLite，仅迁移一次，原文件保留；不合并旧项目统计。
- `data/backups/`：加密配置备份，包含渠道凭据、客户端密钥哈希及当前周期配额，不包含对话内容、请求历史或管理员密码。
- `data/restore-pending.json`：仅用于恢复中断时确保配置与配额一致，启动时自动处理。若看到此文件，不要手动删除或公开。
- `data/backup-key.json`：自动备份使用的本地派生密钥；导入到其他环境时仍需输入备份密码。

前端按职责组织，使用 `@/` 引用 `src/`：

```text
src/
  api/          # 按业务拆分的请求接口
  assets/       # 图标、全局样式和主题
  components/   # 按业务复用的表单、抽屉和筛选组件
  composables/  # 提示、表格操作和未保存提醒
  layouts/      # 导航、刷新与页面容器
  providers/    # 上游渠道独立配置表单
  router/       # 页面路由和导航定义
  store/        # 管理状态、登录状态和界面偏好
  types/        # 公共类型
  utils/        # 格式化、复制、下载和示例生成
  views/        # 渠道、密钥、统计、请求、检测、调试、文档、设置
```

统一入口可在输出开始前按优先级切换同模型渠道；指定渠道地址只使用该渠道。连续失败达到阈值后进入冷却，页面可重置。每个尝试渠道独立执行其响应头、首字、流式空闲与总时长限制；整次对话最长 15 分钟，模型检测单次最长 30 秒。

密钥支持模型白名单、并发限制及每日 / 每月请求、Token、费用额度。周期按北京时间计算；请求额度在转发前扣除，Token / 费用在结束后结算，单次请求可能超额。上游明确拒绝的请求（例如 HTTP 429）不影响 Token / 费用结算；已受理但缺少用量，或计费情况不明确时，仍暂停有对应限额的密钥。更新不会清空已有配额计数。统计只汇总已知值，客户端断开单独计数。

编辑密钥可选择「轮换密钥」：旧密钥立即失效，新密钥仅显示一次，渠道权限、配额和已用额度保留。恢复较早的配置备份时，已有密钥会保留最近一次轮换结果，避免旧密钥重新生效。

每个接口响应都带 `X-Request-Id`，对话请求可在「更多筛选」中按这个 ID 查找，也可按客户端、在线调试、模型检测区分来源。详情支持复制 ID，CSV 使用同一套筛选条件。历史时间筛选的趋势图按所选结束时间展示，长时间范围自动调整粒度。

点击用量排行的渠道、模型或密钥名称，跳转到请求记录首页，保留当前时间范围和其他筛选项。模型沿用现有的关键词筛选。

旧根目录和旧 `openrouter-proxy` 不属于新项目依赖。保留本目录及数据目录即可运行；现有服务由使用者自行管理。

## 构建与验证

修改完成后运行适当测试、类型检查与生产构建。使用隔离数据与模拟上游完成验证，不启停服务。浏览器验证同时覆盖渠道状态开关与筛选下拉框、新增页面、密钥轮换、调试流与窄屏筛选。

```powershell
npm test
npm run check
npm run build
```

测试直接调用处理函数并模拟上游，不监听端口，不启停服务，不消耗真实上游额度。

可选浏览器验证：`node scripts/check-ui.mjs`。使用本机 Chrome 或 Edge，通过调试管道和内存模拟请求验证界面，不启动网页服务、不监听端口；截图写入 `reports/`。浏览器路径可用 `UI_BROWSER_PATH` 指定；要验证隔离构建，可用 `UI_DIST_DIR` 指定工作区内的产物目录。

手动运行 `node scripts/probe-models.mjs` 会向真实上游发请求。必须同时明确设置 `PROXY_TEST_BASE_URL` 和专用 `PROXY_TEST_API_KEY`；只使用可信目标，非本机部署建议使用 HTTPS。
