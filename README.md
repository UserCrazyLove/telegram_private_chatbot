# 🤖 Telegram Private Chatbot (v6.0)

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/jikssha/telegram_private_chatbot)
![GitHub stars](https://img.shields.io/github/stars/jikssha/telegram_private_chatbot?style=social)
![License](https://img.shields.io/badge/License-MIT-blue.svg)
[![Telegram](https://img.shields.io/badge/Telegram-DM-blue?style=social&logo=telegram)](https://t.me/vaghr_wegram_bot)
[🇺🇸 English](README_EN.md) | [🇨🇳 简体中文](README.md)

基于 Cloudflare Workers 的 Telegram 双向私聊机器人。支持 Turnstile 验证、广告拦截、审核队列和管理员话题面板。

> **升级提醒**　请先阅读[新版激活步骤](#最后一步激活-webhook-至关重要)。必须配置 WEBHOOK_SECRET 并重新注册 Webhook。旧用户首次联系需要重新验证，原白名单、黑名单和话题映射继续有效。

## 📑 目录 (Table of Contents)

* [✨ 核心特性](#-核心特性)
* [🛠️ 管理员指令](#-管理员指令)
* [🚀 部署教程](#-部署教程)
    * [方法一：GitHub 一键连接 (推荐)](#方法一github-一键连接部署-推荐-)
    * [方法二：手动复制部署](#方法二手动复制部署-简单直接)
    * [最后一步：激活 Webhook](#最后一步激活-webhook-至关重要)
* [❓ 常见问题 (FAQ)](#-常见问题-faq)
* [📈 Star History](#-star-history)

---

## ✨ 核心特性

v4.0 版本移除了所有不稳定的外部 API 依赖，专注于**极致的速度**与**绝对的稳定性**。

| 特性 | 描述 |
| :--- | :--- |
| **🔐 人机验证** | 默认使用 Telegram Mini App + Turnstile，可切换两轮本地验证。普通验证有效期为 30 天。 |
| **🛡️ 反垃圾** | 按风险拦截或送审，管理员私聊发送 `/security` 管理。 |
| **💬 话题群组管理** | 利用 **Telegram Forum Topics** 功能，自动为每位私聊用户创建一个独立的话题，消息隔离，管理井井有条。 |
| **👮 隐形指令系统** | 自动**拦截**用户端发送的 `/` 开头指令，防止普通用户骚扰管理员。管理指令仅在管理员群组内生效。 |
| **🔒 权限控制** | 强大的指令集：支持 **封禁 (/ban)**、**解封 (/unban)**、**结单 (/close)** 和 **永久信任 (/trust)** 等操作。 |
| **☁️ Serverless** | 完全基于 Cloudflare Workers 运行。**0 成本**、无需服务器、无需运维、抗高并发。 |
| **📸 多媒体支持** | 完美支持文本、图片、视频、文件等多种消息格式的双向转发，不丢失任何细节。 |

---

## 🛠️ 管理员指令

> **注意**：以下指令仅在 **管理员群组的话题内** 有效。用户在私聊窗口发送指令会被静默拦截，不会对管理员造成骚扰。
>
> 管理员可使用话题内置顶面板或指令。第一次有效 Webhook 请求后自动注册命令菜单。手动访问 `/?setup=1` 时需携带 `X-Telegram-Bot-Api-Secret-Token` 请求头。

| 指令 | 作用 | 适用场景 |
| :--- | :--- | :--- |
| `/menu` | **控制面板**<br>在当前话题重新下发一张带按钮的面板。 | 面板被删或旧话题没有面板。 |
| `/help` | **指令列表**<br>在当前话题列出全部可用指令。 | 忘记命令时查看。 |
| `/close` | **强制关闭对话**<br>机器人会提示用户对话已结束，并拒收新消息。 | 工单处理完成，礼貌结束咨询。 |
| `/open` | **重新开启对话**<br>恢复对该用户的消息转发。 | 误操作关闭，或用户需再次联系。 |
| `/ban` | **封禁用户**<br>机器人将完全无视该用户的所有消息（无提示）。 | 遇到恶意刷屏、广告机器人。 |
| `/unban` | **解封用户**<br>恢复该用户的正常通讯权限。 | 给予改过自新的机会。 |
| `/trust` | **永久信任**<br>该用户将永久免除人机验证（永不过期）。 | 熟人、VIP 客户、长期合作伙伴。 |
| `/untrust` | **取消永久信任**<br>清除信任标记，下次发消息需重新验证。 | 撤销误给的信任。 |
| `/reset` | **重置验证**<br>强制清除该用户的验证状态，下次需重新验证。 | 测试验证流程，或怀疑账号被盗。 |
| `/info` | **查看信息**<br>显示当前用户的 UID、话题 ID 和链接。 | 查询用户资料。 |
| `/cleanup` | **批量清理**<br>扫描并清理已删除话题的用户数据。 | 清理失效用户。 |

> 💡 未知指令只会在当前话题内提示，**不会**被误发给用户。

### 💬 管理员私聊控制台

管理员**私聊**机器人时，消息**不会**被当成客服请求转发进群（不会给自己建话题），而是打开一个控制台：

| 私聊发送 | 效果 |
| :--- | :--- |
| `/start` `/menu` `/topics` | 打开控制台，列出最近的话题，点击进入详情并操作（关闭/恢复、封禁/解封、永久信任、重置验证、用户信息） |
| `/security` `/review` `/banlog` | 安全中心、待审核、封禁日志 |
| `/wordlist` `/blacklist` `/whitelist` | 词库、黑名单、白名单 |
| `/help` | 查看全部指令 |
| 其它指令 | 提示"请在群组话题内执行" |
| 普通文本 | 静默忽略，不刷屏 |

> ⚠️ 群管理员同样适用（`ADMIN_IDS` 未配置时会用 `getChatMember` 判断）。如果你希望某个账号仍能作为普通用户私聊测试，请把它从 `ADMIN_IDS` 中排除，并确保它不在群管理员列表里。

---

## 🚀 部署教程

### 前置准备
1.  **Telegram Bot**：找 [@BotFather](https://t.me/BotFather) 申请一个机器人，获取 `Token`。
    * *重要设置*：在 BotFather 中关闭 **Group Privacy** (`/mybots` > Settings > Group Privacy > Turn off)。
2.  **管理员群组**：创建一个 Telegram 群组，并**开启话题功能 (Topics)**。
    * 将机器人拉入群组，并设为**管理员**（给予管理话题权限）。
    * 获取群组 ID（通常以 `-100` 开头）。
     ``获取 SUPERGROUP_ID 小技巧：
在 Telegram 桌面端右键群内任意消息，复制消息链接；链接里会有一段 -100xxxxxxxxxx 或 xxxxxxxxxx；若只看到纯数字 xxxxxxxxxx，在前面加上 -100，就是完整的 SUPERGROUP_ID（私密频道/群组同理）。``

### 方法一：GitHub 一键连接部署 (推荐 ★)

这是最简单的自动化部署方式，当您更新 GitHub 仓库时，Cloudflare 会自动重新部署您的 Worker。

1.  **Fork 本仓库** 到您的 GitHub 账户。
2.  登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)。
3.  导航到 **Workers & Pages** -> **Create Application**。
4.  点击 **Connect to Git** 标签页。
5.  授权 Cloudflare 访问您的 GitHub，并选择您刚才 Fork 的 `telegram_private_chatbot` 仓库。
6.  **配置部署设置**：
    * 项目名称：`telegram-private-chatbot` (或任意名称)。
    * 生产分支：通常是 `main` 或 `master`。
    * 其余保持默认，点击 **Save and Deploy**。
7.  **⚠️ 关键步骤：绑定数据库与变量**
    * 部署完成后，进入该 Worker 的 **Settings** -> **Variables** 页面。
    * **绑定 KV 数据库** (必须)：
        * 在 Cloudflare 左侧菜单 **KV** 中创建一个新的 Namespace（例如叫 `TOPIC_MAP`）。
        * 回到 Worker 的 Variables 页面，向下滚动到 **KV Namespace Bindings**。
        * 点击 **Add binding**，变量名填写 `TOPIC_MAP` (必须全大写)，Namespace 选择刚才创建的那个。
    * **添加环境变量**：
        * `BOT_TOKEN`: 你的机器人 Token。
        * `SUPERGROUP_ID`: 你的群组 ID (例如 -100123...)。
8.  **最后一步**：配置完成后，点击页面顶部的 **Deployments** 标签，找到最新的部署记录，点击右侧的 **Retry deployment** (重新部署)，让变量生效。

### 方法二：手动复制部署 (简单直接)

如果您不想关联 GitHub，可以直接复制代码。

1.  登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)。
2.  进入 **Workers & Pages** -> **Create Application** -> **Create Worker** ，选择从`hello world`开始。
3.  命名你的 Worker，点击 **Deploy**。
4.  点击 **Edit code**，将本项目 `worker.js` 的所有代码复制粘贴进去，覆盖原代码。
5.  点击右上角 **Deploy** 保存。
6.  **配置 KV 与变量**：
    * 去 **Settings** -> **Variables**。
    * 添加 KV 绑定：Variable name 填 `TOPIC_MAP`，并绑定一个 KV 数据库。
    * 添加环境变量：`BOT_TOKEN` 和 `SUPERGROUP_ID`。
    * 点击 **Save and Deploy**。

---

### 最后一步：激活 Webhook (至关重要)

1. 保留 `TOPIC_MAP`、`BOT_TOKEN`、`SUPERGROUP_ID`。在 Worker Secrets 中设置 `WEBHOOK_SECRET`，建议使用 32 字节随机数的十六进制文本。与 Telegram 的 `secret_token` 必须完全一致。缺少密钥会返回 503，密钥不符会返回 403。
2. 设置 `PUBLIC_ORIGIN` 为 Worker 的 HTTPS 地址，例如 `https://bot.example.org`，不带路径或尾部斜杠。在 Cloudflare Turnstile 创建托管型组件，将同一域名加入主机名列表。配置 `TURNSTILE_SITE_KEY` 和 Secret `TURNSTILE_SECRET`。验证页在 `/verify`，由机器人发出的 Mini App 按钮打开。服务端检查 Telegram 签名、时间、用户身份、挑战及 Turnstile 返回值。
3. 可选配置 `ADMIN_IDS`，用逗号分隔管理员数字 ID。未指定时按群管理员身份判断。首次部署想使用本地验证可设 `VERIFY_MODE=local`。安全中心保存的设置优先。Turnstile 配置失败不会自动降级。
4. 部署 Worker。在本地 PowerShell 进程中提供与 Worker 一致的 `PUBLIC_ORIGIN`、`WEBHOOK_SECRET` 和 `BOT_TOKEN` 环境变量后执行以下命令。不要把密钥提交到仓库。
```powershell
$body = @{
    url = $env:PUBLIC_ORIGIN
    secret_token = $env:WEBHOOK_SECRET
    allowed_updates = @('message','callback_query')
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "https://api.telegram.org/bot$($env:BOT_TOKEN)/setWebhook" -ContentType 'application/json' -Body $body
```

确认返回 `ok=true`。用普通账号发 `/start`，在 Telegram 内完成验证，再用管理员账号私聊 `/security`。升级无需删除旧 Webhook 或清空 KV。

### 防护和审核

- 默认严格模式。明确广告、已确认模板及自定义强制词会静默封禁并清除验证。可疑消息暂存 7 天，管理员通过 `/review` 处理。放行仅投递文字、说明和链接快照。普通文字按审核过的快照发送，媒体沿用原转发流程。
- 验证前暂存最多 10 条文字，6 分钟过期。验证失败后需重发。连续失败 3 次限制 15 分钟，24 小时窗口内达到 6 次限制一天。新用户默认只能发文字，管理员成功回复后可发媒体。图片、视频和二维码未做像素级识别，检测范围为说明、文件名和链接等字段。
- 宽松、标准、严格的基础送审分数依次为 70、50、30。已回复用户通常提高 20 分。极严模式仅白名单直达。`/threshold 35` 设置自定义阈值。5 分钟内自动封禁不同账号达到 `RAID_LIMIT`（默认 20）时进入极严模式 30 分钟。配置过 `ADMIN_IDS` 的管理员可收到通知。
- `/addword 高价收币+秒结` 要求同时命中两个条件。`/addword re:^测试[甲乙]` 使用受限正则，支持字母、数字、汉字、点、锚点、字符组和分支。`/delword` 后跟原规则删除。自定义规则可能误封，先用测试账号确认。`/unban 用户ID` 解除封禁。误标模板还需从模板库删除。
- 话题面板标记最近消息会封禁用户。近 24 小时内有足够长的文字指纹时还会记住模板。`/trust 用户ID` 跳过验证和内容检查，`/untrust 用户ID` 取消。旧白名单用户首次联系时补入列表。
- 绑定 Workers AI 为 `AI` 后可在安全中心主动开启，默认关闭。可用 `AI_MODEL` 指定兼容模型。启用后未直接拦截的新用户文本和部分风险文本会发送至模型，最多 1500 字符，AI 可疑或出错时送人工审核。注意隐私和调用费用。
- 封禁日志保留 30 天，统计按 UTC 日计算。KV 为最终一致存储，高并发下计数、验证和去重可能延迟或重复。请监控 KV 读写、列表和子请求额度。单元测试使用 Node.js 22.12+ 运行 `node --test security.test.mjs`。

---

## ❓ 常见问题 (FAQ)

**Q1: 为什么点击验证按钮没有反应？**
A: 请检查 Webhook 是否正确设置。必须确保 Telegram 允许发送 `callback_query` 事件。请务必执行上述“最后一步”中的重置操作。

**Q2: 为什么机器人无法在群里创建话题？**
A: 请确保：1. 群组 ID 正确（-100开头）；2. 群组已开启 Topics 功能；3. 机器人是群管理员且拥有 "Manage Topics" 权限。

**Q3: 为什么人机验证能通过收不到转发的消息？**
A: 请检查 `/review`、黑名单、用户媒体权限和 Worker 日志，再确认变量及 Webhook 密钥一致。
  如果依然无法正常转发消息，尝试完成所有步骤后，最后再添加bot的管理员权限。

**Q4: 为什么webhook设置失败？**
A: 如果你设置了自定义域名不成功，Webhook 改回 workers.dev 域名再尝试。这种情况是你域名解析失败或者网络环境阻断造成的

---

## 🔒 安全说明

> [!IMPORTANT]
> 请妥善保管您的 Bot API Token ，不要泄露，这些信息关系到您服务的安全性。

---

## 📈 Star History

[![Star History Chart](https://api.star-history.com/svg?repos=jikssha/telegram_private_chatbot&type=date&legend=top-left)](https://www.star-history.com/#jikssha/telegram_private_chatbot&type=date&legend=top-left)

---
**如果这个项目对你有帮助，请给个 Star ⭐️ 吧！**
