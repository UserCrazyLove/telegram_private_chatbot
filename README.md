# Telegram Private Chatbot

**简体中文** · [English](README_EN.md) · [部署](#部署到-cloudflare) · [管理员指令](#管理员指令) · [常见问题](#常见问题)

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE) [![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/workers/) [![Telegram Bot API](https://img.shields.io/badge/Telegram-Bot%20API-26A5E4?logo=telegram&logoColor=white)](https://core.telegram.org/bots/api)

让访客通过 Telegram 机器人联系你。每位访客在管理群中拥有独立话题，你在话题里回复，机器人就把消息送回对方的私聊。访客无需加入管理群，你也无需公开个人账号。

> **项目来源**　本项目基于 [jikssha/telegram_private_chatbot](https://github.com/jikssha/telegram_private_chatbot) 开发，现由 [UserCrazyLove](https://github.com/UserCrazyLove/telegram_private_chatbot) 独立维护。感谢上游作者和贡献者提供双向私聊与话题管理的基础实现。

## 消息如何处理

```mermaid
flowchart LR
    A[访客私聊] --> B{身份验证与内容检查}
    B -->|通过| C[管理群专属话题]
    B -->|可疑| D[管理员审核队列]
    B -->|明确广告| E[静默封禁]
    D -->|放行文字| C
    C -->|管理员回复| A
```

默认使用严格防护。访客发送 `/start` 后，在 Telegram 内打开 Turnstile 验证页。普通验证有效期为 30 天。首次联系请先发文字，管理员成功回复后再发送图片、视频和文件。

| 场景 | 默认处理 |
| --- | --- |
| 正常咨询 | 通过检查后创建或复用话题，按已检查的文字快照投递 |
| 新访客发送链接、联系方式或疑似推广 | 暂存到 `/review`，管理员可放行文字、丢弃或封禁 |
| 明确广告、已标记模板或自定义强制规则 | 在创建话题前拦截，清除验证状态，后续消息静默忽略 |
| 多个账号短时间内发送广告 | 5 分钟内自动封禁达到 20 个不同账号时，进入极严模式 30 分钟，仅白名单可直接投递 |

过滤器会识别变形文字、隐藏链接和重复模板，覆盖博彩、招嫖、诈骗、币商、灰产、频道及机器人推广等类别。媒体检查覆盖说明、文件名等信息，**不识别图片内文字或二维码**。自动判定可能误伤，管理员可复核并解封。

## 部署到 Cloudflare

> [!IMPORTANT]
> [wrangler.toml](wrangler.toml) 对应本仓库的线上实例。**首次部署请先替换 `TOPIC_MAP` 的 KV 命名空间 ID**，再连接自动构建。已有实例请直接看[更新已有实例](#更新已有实例)。

### 1. 准备机器人和管理群

1. 在 [@BotFather](https://t.me/BotFather) 创建机器人，保存 Bot Token。
2. 创建一个私有超级群组并开启话题功能。将机器人设为管理员，授予管理话题、置顶和删除消息的权限。仅邀请可信成员，群成员可以看到访客消息。
3. 记下群组数字 ID（以 `-100` 开头）及管理员的 Telegram 数字 ID。

### 2. 创建自己的存储并部署

安装 Node.js 22.12+ 和 Git，在终端执行以下命令。使用 GitHub 自动部署时，请在自己的仓库副本里完成配置。

```sh
git clone https://github.com/UserCrazyLove/telegram_private_chatbot.git
cd telegram_private_chatbot
npx wrangler login
npx wrangler kv namespace create TOPIC_MAP
```

打开 [wrangler.toml](wrangler.toml)，将 `[[kv_namespaces]]` 下现有的 `id` 替换为刚创建的 ID。需要自定义 Worker 名称时修改文件顶部的 `name`。保留 `keep_vars = true`、`ACCESS_STATE` 绑定和 `[[migrations]]`。未使用 Workers AI 时可移除 `[ai]` 配置段。

```sh
npx wrangler deploy
```

记录输出的 HTTPS 地址。首次部署后先配置下列变量，再注册 Webhook。后续可以使用同一条命令更新，也可以将自己的仓库连接至 Cloudflare Workers Builds。

### 3. 配置验证和环境变量

在 [Cloudflare 控制台](https://dash.cloudflare.com/) 创建 Managed 类型的 Turnstile 组件。Hostname 填实际访问的域名，例如 `bot.example.org`。在原 Worker 的 **Settings → Variables and Secrets** 中添加以下配置并保存部署。

| 名称 | 类型 | 用途 |
| --- | --- | --- |
| `BOT_TOKEN` | Secret | BotFather 提供的令牌 |
| `WEBHOOK_SECRET` | Secret | 自行生成的随机密钥，需与 Telegram 注册值一致 |
| `SUPERGROUP_ID` | Text | 管理群 ID，保留负号 |
| `PUBLIC_ORIGIN` | Text | 例如 `https://bot.example.org`，不带路径或末尾斜杠 |
| `TURNSTILE_SITE_KEY` | Text | Turnstile 站点密钥 |
| `TURNSTILE_SECRET` | Secret | Turnstile 服务端密钥，与 Webhook 密钥分开保存 |
| `ADMIN_IDS` | Text，可选 | 逗号分隔的私聊管理员 ID，也用于应急通知。未配置时查询群管理员身份 |
| `VERIFY_MODE` | Text，可选 | 设为 `local` 使用两轮本地验证，可省略 Turnstile 密钥。安全中心已保存的模式优先 |
| `RAID_LIMIT` | Text，可选 | 应急保护触发账号数，默认 `20`，范围 2–100 |
| `AI_MODEL` | Text，可选 | Workers AI 文本分类使用的兼容模型 |
| `API_BASE` | Text，可选 | 自定义 Telegram Bot API 根地址，仅使用可信服务 |

生成 Webhook 密钥可运行 `node -p "require('node:crypto').randomBytes(32).toString('hex')"`。请保存在密码管理器中，避免提交到 Git 或贴进聊天记录。

### 4. 注册 Webhook

在 PowerShell 7 中运行以下脚本，输入与 Worker 一致的配置。使用本地验证时也要输入 Worker 的 HTTPS 地址。

```powershell
$token = Read-Host 'Bot Token' -MaskInput
$secret = Read-Host 'WEBHOOK_SECRET' -MaskInput
$origin = (Read-Host 'Worker HTTPS URL').Trim().TrimEnd('/')
$body = @{
    url = $origin
    secret_token = $secret
    allowed_updates = @('message', 'callback_query')
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "https://api.telegram.org/bot$token/setWebhook" -ContentType 'application/json' -Body $body
```

确认返回 `ok=true`。用普通账号发送 `/start`，完成验证后发送 `hello`，在管理群对应话题内回复，确认两端都收到消息。再用管理员账号私聊机器人发送 `/security`。

## 更新已有实例

- 保留原 Worker 名称、域名、KV ID、密钥及 `ACCESS_STATE` 迁移历史。合并新代码前先比较 `wrangler.toml`。`keep_vars` 保留面板变量，KV、AI 和 Durable Objects 等资源绑定仍需在配置文件中声明。
- 从 v5 升级时补齐 Webhook 和验证配置，重新注册带 `secret_token` 的 Webhook。原话题映射、黑名单、永久信任状态可继续使用，普通用户需重新验证。
- 日常更新无需清空 KV。检查 Cloudflare 的部署记录、绑定和变量。只有地址、令牌、Webhook 密钥或订阅事件变更时才需要更新 Webhook。

## 管理员指令

### 私聊机器人

| 指令 | 操作 |
| --- | --- |
| `/menu`、`/topics`、`/start` | 浏览最近创建的话题，每页 8 条，最多 40 条。回复访客请到管理群对应话题 |
| `/help` | 查看管理员私聊指令及参数 |
| `/info ID` | 查看已有话题的访客资料和私聊入口 |
| `/security`、`/antispam`、`/spamstats` | 查看今日统计，切换防护等级、验证模式、媒体权限和 AI 审核 |
| `/review` | 查看可疑内容、风险分数和命中原因。放行时只发送文字、说明和链接 |
| `/banlog`、`/blacklist`、`/whitelist` | 查看封禁记录、黑名单和信任用户 |
| `/ban ID`、`/unban ID`、`/reverify ID` | 封禁、解封或要求指定用户重新验证 |
| `/trust ID`、`/untrust ID` | 授予或撤销永久信任。信任用户跳过验证和内容检查 |
| `/wordlist`、`/templates` | 管理分类、强制规则和已确认广告模板 |
| `/addword 规则`、`/delword 规则` | 新增或删除同一条自定义规则 |
| `/threshold 35` | 切换到自定义防护并设置送审分数 |

管理列表优先显示昵称、@用户名和 TGID。资料不可用时保留数字 ID。命令中的 `ID` 均指对方的 Telegram 数字 ID。

例如 `/addword 高价收币+秒结` 要求两个条件同时出现。`/addword re:^测试[甲乙]` 使用受限正则。自动封禁开启时，自定义规则命中会直接封禁，建议避免使用“合作”等常见单词。误标广告模板后，先在 `/templates` 删除模板，再用 `/unban ID` 解封。

### 在管理群话题内

直接发送普通消息即可回复对方。`/menu` 打开当前话题面板，`/info` 查看用户，`/close` 和 `/open` 暂停或恢复对话。`/ban`、`/unban`、`/trust`、`/untrust` 和 `/reset` 作用于当前话题用户，无需附加 ID。

`/cleanup` 会扫描并清理已删除话题的用户映射和验证记录。`/help` 显示群内命令。

## 数据与隐私

- `TOPIC_MAP` 保存话题映射、权限和审核数据。验证前最多暂存 10 条文字，6 分钟过期。待审核消息保留 7 天，封禁日志保留 30 天。日志过期不会自动解除永久封禁。
- `ACCESS_STATE` 使用 SQLite Durable Objects 协调验证页与 Telegram 消息入口的近期状态，降低跨节点缓存延迟导致的重复验证。它还按相册暂存媒体文件 ID 和说明，合并发送时取出并删除，未取出的数据约 60 秒后清理。频率统计与模板去重仍受 KV 最终一致性影响。
- Workers AI 默认关闭。绑定 `AI` 后可在 `/security` 开启。符合条件的消息最多取 1500 个字符提交给模型，判为可疑或调用报错时转人工审核。启用前请评估隐私要求和 Cloudflare 用量费用。

## 常见问题

| 现象 | 优先检查 |
| --- | --- |
| 更新后机器人不回复 | 检查生产环境 `TOPIC_MAP`、`BOT_TOKEN` 和 `SUPERGROUP_ID`。Webhook 返回 403 时核对双方密钥，503 时检查 `WEBHOOK_SECRET` 是否缺失 |
| 验证页打不开或反复验证 | 在 Telegram 内打开最新按钮，核对 `PUBLIC_ORIGIN`、Turnstile 域名和 `ACCESS_STATE` 绑定 |
| 验证通过但管理群没有消息 | 查看 `/review`、`/blacklist`、话题关闭状态和机器人管理话题权限 |
| “点击私聊”缺失或无法打开 | 在对应话题发送 `/info` 获取新卡片。机器人优先使用当前公开用户名。没有用户名时，[Telegram 隐私设置](https://core.telegram.org/bots/api#chatfullinfo)可能限制 ID 链接。可直接在话题中回复，由机器人转达。 |
| 管理员看不到新按钮或昵称 | 重新发送 `/menu` 或 `/security`，历史消息不会自动刷新 |

## 开发与许可

[worker.js](worker.js) 包含 Worker、验证页和 Durable Object。[security.test.mjs](security.test.mjs) 使用模拟的 Telegram、Turnstile 和存储服务，可在本地运行 `node --test security.test.mjs`，无需真实令牌。

本版本中由 UserCrazyLove 持有版权的代码和文档采用 [MIT + NO CLAUDE 许可证（MITNC-1.0）](LICENSE)。这是一份源码可用许可证。第 2 条将 Anthropic、其关联方及条款中定义的其他主体排除在授权范围之外，并要求下游分发时保留这一限制。

[上游项目](https://github.com/jikssha/telegram_private_chatbot)的原有代码和文档继续适用 [MIT 许可证](LICENSES/MIT.txt)，保留 `Copyright (c) 2025 Vaghr` 和完整许可声明。此次变更不影响[此前版本](https://github.com/UserCrazyLove/telegram_private_chatbot/tree/c2738f39ba9af5b2a83e1a5872b79046b26ac878)已授予的 MIT 权利。

查看[本仓库的更新记录](https://github.com/UserCrazyLove/telegram_private_chatbot/commits/main/)。
