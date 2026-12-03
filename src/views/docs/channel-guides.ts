import type { ProviderType } from '@/types'

type GuideLink = { label: string; href: string }
type CredentialFlow = { title?: string; links: GuideLink[]; steps: string[] }
type Guide = {
  label: string
  credentialNotice?: string
  credentialFlows: CredentialFlow[]
  fields: { name: string; required: boolean; description: string }[]
  modelSteps: string[]
  modelLinks?: GuideLink[]
}

export const channelGuides: Record<ProviderType, Guide> = {
  workbuddy: {
    label: 'WorkBuddy',
    credentialNotice: '两段 JSON 来自网页登录响应，不是公开 API Key。仅使用获准接入的账号，勿分享令牌响应。',
    credentialFlows: [{
      links: [{ label: '打开 WorkBuddy 官网', href: 'https://www.workbuddy.ai/' }],
      steps: [
        '用 Chrome 或 Edge 打开 WorkBuddy 官网。登录前按 F12，进入「网络（Network）」，勾选「保留日志（Preserve log）」。',
        '按网页提示正常登录；如果出现账号或组织选择，选要接入的账号。回到「网络」，选择 Fetch/XHR。',
        '账号列表 JSON：在过滤框输入 console/accounts。点开匹配的请求，在「响应（Response）」里确认 code 为 0 且包含 data.accounts，然后复制整个响应正文。',
        '令牌响应 JSON：把过滤词改成 console/login/enterprise。复制同一次登录中 code 为 0 且包含 data.accessToken 和 data.refreshToken 的完整响应正文。',
        '在「渠道 → 编辑 WorkBuddy → 凭据 → 导入凭据」把两段 JSON 分别粘贴到同名输入框。点「填入表单」，核对后保存。不要复制请求头、Cookie 或 cURL。',
        '若正常登录没有产生这两段响应，请联系组织管理员或 WorkBuddy 支持确认接入方式，拿到授权凭据后可手动填写；不需要自行发送或重放登录请求。',
      ],
    }],
    fields: [
      { name: 'Access Token', required: true, description: '填写 WorkBuddy 签发的 Access Token，不是本站的客户端密钥。' },
      { name: 'Refresh Token', required: false, description: '用于续期。JSON 导入需要此字段；手动填写时可留空。' },
      { name: '用户 ID', required: true, description: '填签发资料中的同账号用户 ID，不填手机号、昵称或邮箱。' },
      { name: 'UIN', required: false, description: '仅在签发资料明确提供 UIN 时填写。' },
      { name: 'Token 到期时间', required: false, description: '按签发资料注明的到期时间填写，未注明可留空。' },
    ],
    modelSteps: [
      '向签发方确认账号可用的 API 模型 ID；客户端界面显示的模型名称不一定就是 API ID。',
      '将确认的 ID 填到「编辑渠道 → 模型」的「上游模型」。本站不会自动拉取 WorkBuddy 目录；默认映射也不代表账号已开通。',
      '保存并启用渠道，到「模型检测」选择 WorkBuddy，单独检测对应模型。',
    ],
  },
  openrouter: {
    label: 'OpenRouter',
    credentialFlows: [{
      links: [{ label: '打开 OpenRouter Keys', href: 'https://openrouter.ai/settings/keys' }],
      steps: [
        '打开 Keys 页面，登录你的 OpenRouter 账号；如页面要求，先选择工作区。',
        '点击创建 API Key，给密钥起名并确认创建。复制新生成的 Key，只保存到可信的位置。',
      ],
    }],
    fields: [{ name: '上游 API Key', required: true, description: '在本站「添加渠道 → OpenRouter → 凭据」粘贴新 Key，然后保存。不要用本站 API Keys 页面发的客户端密钥。' }],
    modelSteps: [
      '免费模型：保存渠道后，打开「编辑渠道 → 模型 → 获取免费模型」，再保存新增的映射。',
      '手动添加：打开 OpenRouter 模型目录，点进目标模型，复制完整的 ID（提供商/模型），填到「编辑渠道 → 模型」的「上游模型」。',
    ],
    modelLinks: [{ label: '打开 OpenRouter 模型目录', href: 'https://openrouter.ai/models' }],
  },
  zai: {
    label: '智谱 / Z.ai',
    credentialFlows: [
      {
        title: '智谱（国内）',
        links: [
          { label: '标准 API Keys', href: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys' },
          { label: '个人编程套餐', href: 'https://bigmodel.cn/coding-plan/personal/overview' },
          { label: '团队编程套餐', href: 'https://bigmodel.cn/coding-plan?z_plan=team' },
        ],
        steps: [
          '标准 API：登录智谱，在「个人中心 → API Keys」创建并复制标准 Key。本站上游地址选「智谱开放平台」。',
          'Coding Plan：用个人套餐时到「个人编程套餐 → 套餐概览」获取；用团队套餐时到「团队编程套餐 → 我的套餐」获取。本站选「智谱 GLM Coding Plan」。',
        ],
      },
      {
        title: 'Z.ai（国际）',
        links: [
          { label: 'Z.ai API Keys / 个人套餐', href: 'https://z.ai/manage-apikey/apikey-list' },
          { label: 'Z.ai 团队套餐', href: 'https://z.ai/manage-apikey/coding-plan/team/my-plan' },
          { label: 'Z.ai Coding Plan 文档', href: 'https://docs.z.ai/devpack/quick-start' },
        ],
        steps: [
          '标准 API：登录 Z.ai，在 API Keys 页面创建并复制 Standard API Key。本站选「Z.ai 开放平台」。',
          'Coding Plan：个人用户到「Personal Coding Plan → Plan Overview」创建 Key；团队成员到「Team Coding Plan → My Plan」创建。本站选择「Z.ai Coding Plan」。',
        ],
      },
    ],
    fields: [
      { name: '上游 API Key', required: true, description: '在本站「添加渠道 → 智谱 / Z.ai → 连接」选择对应入口并粘贴 Key。仅在套餐条款允许当前接入方式时使用 Coding Plan，否则用标准 API。' },
      { name: 'Coding Plan 套餐规格', required: false, description: '可手动选 Lite / Pro / Max。本站只估算经本站调用的积分；滚动近 7 天不等于官方订阅周。套餐与实际余量请在上游控制台查看。' },
    ],
    modelSteps: [
      '保存密钥后，打开「编辑渠道 → 模型 → 获取模型」，勾选后点「添加所选」，再保存。',
      '如果入口不返回目录，到所用平台或套餐的模型文档复制准确的模型 ID，手动填到「上游模型」。开放平台的模型不一定属于 Coding Plan。',
    ],
    modelLinks: [
      { label: '智谱模型概览', href: 'https://docs.bigmodel.cn/cn/guide/start/model-overview' },
      { label: '智谱 Coding Plan', href: 'https://docs.bigmodel.cn/cn/coding-plan/overview' },
      { label: 'Z.ai API 文档', href: 'https://docs.z.ai/guides/overview/quick-start' },
    ],
  },
  cloudflare: {
    label: 'Cloudflare Workers AI',
    credentialNotice: '只想免费使用，请在 Cloudflare 确认账号是 Workers Free。每天 10,000 Neurons，00:00 UTC（北京时间 08:00）重置。「免费额度保护」是本站拦截，不能替代套餐确认。',
    credentialFlows: [{
      links: [
        { label: '打开 Cloudflare Workers AI', href: 'https://dash.cloudflare.com/?to=/:account/ai/workers-ai' },
        { label: '官方凭据步骤', href: 'https://developers.cloudflare.com/workers-ai/get-started/rest-api/' },
        { label: '免费额度规则', href: 'https://developers.cloudflare.com/workers-ai/platform/pricing/' },
      ],
      steps: [
        '登录 Cloudflare，选择账号，打开「Workers AI → Use REST API」。',
        '点「Create a Workers AI API Token」，确认目标账号，创建并复制 API Token。手动创建令牌时，给该账号的 Workers AI Read 和 Edit 权限；查询付费订阅和账号 Neurons 可另加 Billing Read、Account Analytics Read 只读权限。控制台开启「自动刷新」时，会为启用的渠道定期查询；也可手动检测。',
        '在同一页「Get Account ID」复制 Account ID。回到本站「添加渠道 → Cloudflare Workers AI → 连接」，填写两项后保存。',
      ],
    }],
    fields: [
      { name: 'Account ID', required: true, description: '填写同一账号的 32 位 Account ID，不是 Zone ID。' },
      { name: 'API Token', required: true, description: '填写刚创建的 Workers AI API Token，不是 Global API Key。' },
      { name: '免费额度保护', required: false, description: '开启后，本站在检测到用量达到阈值时拦截后续调用。上游统计有延迟，不能保证 Workers Paid 不产生超额费用。' },
    ],
    modelSteps: [
      '保存渠道后打开「编辑渠道 → 模型 → 获取模型」，选择文本生成模型，点「添加所选」并保存。也可从官方目录复制完整模型 ID，手动填到「上游模型」。',
      'Workers Free 可先试 @cf/zai-org/glm-4.7-flash。目录不等于免费清单，跳过官方详情页标注「Paid access required」的模型。',
      '配置模型后启用渠道，在「模型检测」验证。只想走 Cloudflare 时，使用专属 Base URL 和只授权给该渠道的客户端密钥。',
    ],
    modelLinks: [{ label: 'Workers AI 模型目录', href: 'https://developers.cloudflare.com/workers-ai/models/' }],
  },
  doubao: {
    label: '豆包桌面版',
    credentialNotice: '网页 check_and_get_text 请求附带的是浏览器登录 Cookie，不是凭据响应 JSON，也不能用来确认桌面版渠道可用。不要粘贴整条 cURL。',
    credentialFlows: [{
      title: '获取官方 API Key（不用于桌面版渠道）',
      links: [
        { label: '打开火山方舟控制台', href: 'https://console.volcengine.com/ark' },
        { label: '官方创建步骤', href: 'https://docs.volcengine.com/docs/ark/api-key' },
      ],
      steps: [
        '登录火山引擎，进入火山方舟控制台；首次使用时按控制台提示开通服务。',
        '在控制台选好项目空间，进入「API Key 管理 → 创建 API Key」，创建后查看并复制 Key。',
        '这是方舟 API 的凭据，不是桌面 Cookie。本站目前没有火山方舟渠道，不要把这个 Key 填入下方 Cookie 字段。',
      ],
    }],
    fields: [
      { name: 'Cookie', required: true, description: '在「渠道 → 编辑豆包桌面版 → 凭据」只填获准用于接入的桌面版 Cookie。没有桌面版凭据就先保持停用；不要填网页 cURL 或方舟 API Key。' },
      { name: 'Bot ID', required: true, description: '添加渠道时已经预填；没有明确的接入资料不用改。' },
    ],
    modelSteps: [
      '本站的豆包桌面版没有模型列表可拉取；只支持文本对话，客户端用下方的项目默认别名。',
      '要用方舟 API，在火山方舟控制台的模型广场选模型，再从它的调用说明复制模型 ID 或接入点 ID。两者都不要填到桌面版渠道。',
    ],
  },
}

export function guideProvider(value?: string): ProviderType {
  return value && Object.hasOwn(channelGuides, value) ? value as ProviderType : 'workbuddy'
}
