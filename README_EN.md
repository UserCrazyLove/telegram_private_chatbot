# Telegram Private Chatbot

[简体中文](README.md) · **English** · [Deploy](#deploy-to-cloudflare) · [Admin commands](#admin-commands) · [Troubleshooting](#troubleshooting)

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE) [![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/workers/) [![Telegram Bot API](https://img.shields.io/badge/Telegram-Bot%20API-26A5E4?logo=telegram&logoColor=white)](https://core.telegram.org/bots/api)

Receive private messages through a Telegram bot. Each visitor gets a separate topic in a private admin group. Reply in the topic and the bot delivers your message to the visitor’s private chat. Visitors can reach you without joining the group or knowing your personal account.

> **Upstream** — This project is based on [jikssha/telegram_private_chatbot](https://github.com/jikssha/telegram_private_chatbot) and is now independently maintained by [UserCrazyLove](https://github.com/UserCrazyLove/telegram_private_chatbot). Thank you to the upstream author and contributors for the original two-way messaging and topic management implementation.

## How messages are handled

```mermaid
flowchart LR
    A[Visitor] --> B{Verification and screening}
    B -->|Pass| C[Private admin topic]
    B -->|Suspicious| D[Review queue]
    B -->|Clear spam| E[Silent ban]
    D -->|Approve text| C
    C -->|Admin reply| A
```

Strict mode is the default. Visitors send `/start` and complete Turnstile inside Telegram. Verification lasts 30 days. New visitors start with text and can send media after a successful admin reply. The bot interface is in Chinese.

| Scenario | Default behavior |
| --- | --- |
| Ordinary inquiry | Create or reuse the visitor’s topic and deliver the screened text snapshot |
| Links or contact details from new users, suspected promotions | Hold for `/review`. An admin can approve text, discard the item or ban the sender |
| Clear spam, confirmed templates or custom block rules | Block before topic creation, clear verification and silently ignore further messages |
| Coordinated spam | After 20 distinct accounts are automatically banned in five minutes, only trusted users can send directly for 30 minutes |

Screening checks obfuscated text, hidden links and repeated templates. Built-in rules cover gambling, sexual solicitation, scams, crypto trading ads and channel or bot promotions. Media screening covers captions and filenames. It does **not** read text or QR codes inside images. Admins can review false positives and reverse bans.

## Deploy to Cloudflare

> [!IMPORTANT]
> [wrangler.toml](wrangler.toml) targets this repository’s production instance. **Replace the `TOPIC_MAP` namespace ID with your own before enabling automatic builds.** Already running the bot? See [upgrading an existing instance](#upgrading-an-existing-instance).

### 1. Prepare Telegram

1. Create a bot with [@BotFather](https://t.me/BotFather) and save the token.
2. Create a private supergroup with topics enabled. Make the bot an admin with permission to manage topics, pin messages and delete messages. Invite only trusted members because they can read visitor messages.
3. Record the numeric supergroup ID starting with `-100` and your Telegram admin IDs.

### 2. Create storage and deploy

Install Git and Node.js 22.12 or newer. If you plan to use GitHub builds, commit the configuration to your own repository copy.

```sh
git clone https://github.com/UserCrazyLove/telegram_private_chatbot.git
cd telegram_private_chatbot
npx wrangler login
npx wrangler kv namespace create TOPIC_MAP
```

In [wrangler.toml](wrangler.toml), replace the existing `id` under `[[kv_namespaces]]` with the new namespace ID. Change the top-level `name` if needed. Keep `keep_vars = true`, the `ACCESS_STATE` binding and `[[migrations]]`. You can remove the `[ai]` section if you will not use Workers AI.

```sh
npx wrangler deploy
```

Save the HTTPS address from the output. Configure the Worker before registering the webhook. For future deployments, run the same command or connect your own repository to Cloudflare Workers Builds.

### 3. Configure verification and variables

Create a Managed Turnstile widget in the [Cloudflare dashboard](https://dash.cloudflare.com/). Add the actual hostname, such as `bot.example.org`. Open your Worker’s **Settings → Variables and Secrets**, add the following values and deploy the changes.

| Name | Type | Purpose |
| --- | --- | --- |
| `BOT_TOKEN` | Secret | Token from BotFather |
| `WEBHOOK_SECRET` | Secret | Random secret matching the value registered with Telegram |
| `SUPERGROUP_ID` | Text | Admin group ID including the minus sign |
| `PUBLIC_ORIGIN` | Text | HTTPS origin such as `https://bot.example.org`, without a path or trailing slash |
| `TURNSTILE_SITE_KEY` | Text | Turnstile site key |
| `TURNSTILE_SECRET` | Secret | Turnstile server secret, separate from the webhook secret |
| `ADMIN_IDS` | Optional text | Comma-separated private console admin IDs and emergency alert recipients. If omitted, the bot checks group admin status |
| `VERIFY_MODE` | Optional text | Set `local` for a two-step challenge without Turnstile keys. Saved console settings take precedence |
| `RAID_LIMIT` | Optional text | Emergency threshold, default `20`, range 2–100 |
| `AI_MODEL` | Optional text | Compatible Workers AI model for classification |
| `API_BASE` | Optional text | Custom Telegram Bot API base URL. Use only a trusted endpoint |

Generate a webhook secret with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Store secrets in a password manager and keep them out of Git and chat history.

### 4. Register the webhook

Run the following in PowerShell 7. Use the same values you configured in Cloudflare. Local verification also requires the Worker HTTPS URL for webhook registration.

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

Check for `ok=true`. From a regular account, send `/start`, complete verification and send `hello`. Reply in the corresponding group topic and confirm delivery in both directions. From an admin account, send `/security` privately to the bot.

## Upgrading an existing instance

- Keep your Worker name, domain, KV ID, secrets and `ACCESS_STATE` migration history. Compare `wrangler.toml` before merging. `keep_vars` preserves dashboard variables. Declare KV, AI and Durable Object bindings explicitly in the configuration.
- When upgrading from v5, add the webhook and verification settings and register the webhook with `secret_token`. Existing topics, bans and trusted users carry over. Other users verify again.
- Keep your existing KV data. Check production deployments, bindings and variables after each update. Register the webhook again if the URL, bot token, webhook secret or subscribed events change.

## Admin commands

### Private chat with the bot

| Command | Action |
| --- | --- |
| `/menu`, `/topics`, `/start` | Browse up to 40 recently created topics, eight per page. Reply to visitors in their admin group topics |
| `/help` | List private admin commands and their arguments |
| `/info ID` | View a visitor’s details and available contact link for an existing topic |
| `/security`, `/antispam`, `/spamstats` | View daily statistics and manage protection levels, verification, media permissions and AI review |
| `/review` | Inspect held messages, scores and reasons. Approval sends only text, captions and links |
| `/banlog`, `/blacklist`, `/whitelist` | Browse ban history, banned users and trusted users |
| `/ban ID`, `/unban ID`, `/reverify ID` | Ban, unban or require verification again |
| `/trust ID`, `/untrust ID` | Grant or revoke permanent trust. Trusted users bypass verification and content screening |
| `/wordlist`, `/templates` | Manage categories, custom rules and confirmed templates |
| `/addword RULE`, `/delword RULE` | Add or remove an exact rule |
| `/threshold 35` | Switch to a custom review threshold |

Lists show the visitor’s display name, @username and Telegram ID when available. Use the visitor’s numeric ID for `ID` arguments.

`/addword 高价收币+秒结` requires both phrases. `/addword re:^测试[甲乙]` uses restricted regular expressions. With automatic bans enabled, custom matches trigger a ban. Avoid overly broad terms. To reverse an incorrect template ban, remove the template in `/templates` and run `/unban ID`.

### Inside an admin topic

Send a regular message to reply to the visitor. Use `/menu` for topic controls, `/info` for user details and `/close` or `/open` to pause or resume a conversation. `/ban`, `/unban`, `/trust`, `/untrust` and `/reset` target the current topic’s visitor without an ID.

`/cleanup` scans for deleted topics and removes associated user mappings and verification records. `/help` lists group commands.

## Data and privacy

- `TOPIC_MAP` stores topic mappings, permissions and moderation data. Up to ten text messages can wait for verification for six minutes. Review items expire after seven days and ban logs after 30 days. Expired logs do not lift permanent bans.
- `ACCESS_STATE` uses SQLite Durable Objects to coordinate recent access changes between the Mini App and Telegram webhooks. It also buffers media file IDs and captions for each album until dispatch and clears unclaimed items after about 60 seconds. Rate counters and template deduplication remain subject to KV eventual consistency.
- Workers AI is off by default. Bind `AI` and enable it in `/security` to send up to 1,500 characters from eligible messages to the model. Suspicious results and inference errors go to manual review. Consider privacy requirements and Cloudflare usage charges before enabling it.

## Troubleshooting

| Symptom | Check first |
| --- | --- |
| Bot stops responding after an update | Verify `TOPIC_MAP`, `BOT_TOKEN` and `SUPERGROUP_ID` in production. HTTP 403 suggests mismatched webhook secrets. HTTP 503 can indicate a missing `WEBHOOK_SECRET` |
| Verification fails or repeats | Open the latest button inside Telegram. Check `PUBLIC_ORIGIN`, the Turnstile hostname and the `ACCESS_STATE` binding |
| Verified messages do not reach the group | Check `/review`, `/blacklist`, closed topics and the bot’s topic management permissions |
| Direct chat button is missing or does not open | Send `/info` in the topic for a fresh card. The bot prefers the current public username. Without one, [Telegram privacy settings](https://core.telegram.org/bots/api#chatfullinfo) may restrict ID links. Reply in the topic to reach the visitor through the bot. |
| Admin buttons or names look outdated | Send `/menu` or `/security` again to open a fresh panel |

## Development and license

[worker.js](worker.js) contains the Worker, verification page and Durable Object. Run `node --test security.test.mjs` to execute the [mocked tests](security.test.mjs) locally without live credentials.

The code and documentation in this version for which UserCrazyLove holds copyright are available under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). This is a source-available license. Section 2 excludes Anthropic, its affiliates and other defined parties from the license grant and requires downstream distributors to preserve that exclusion.

Original code and documentation from the [upstream project](https://github.com/jikssha/telegram_private_chatbot) remain under the [MIT License](LICENSES/MIT.txt), including the full permission notice and `Copyright (c) 2025 Vaghr`. This change preserves rights already granted under MIT for [earlier versions](https://github.com/UserCrazyLove/telegram_private_chatbot/tree/c2738f39ba9af5b2a83e1a5872b79046b26ac878).

See this repository’s [commit history](https://github.com/UserCrazyLove/telegram_private_chatbot/commits/main/).
