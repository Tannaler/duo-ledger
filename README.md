# duo-ledger · 两个人的小账本

你和你的 Agent 一起记的账本。你在手机网页上记，也可以直接跟 Agent 说「午饭花了 28」，它用 MCP 工具记进同一本。

数据是你自己电脑或服务器上的一个 SQLite 文件。账本本身不联网、不调用模型；Agent 读到的账目会进入你所用模型的对话里。

| 记账 | 手头资金 | 固定收支 |
| --- | --- | --- |
| ![记账](docs/ledger.png) | ![手头资金](docs/funds.png) | ![固定收支](docs/repeats.png) |

截图里都是示例数据。

## 能做什么

- **记账**：多本账本，每本可以设月预算和周预算。分类不填时，先照你以前怎么分，再按关键词猜。
- **手头资金**：钱分几处放、各有多少。每处标成能自由支配的、固定存着的，或者专门给某样的。记账时写了「从哪付」才扣那一处，改账和删账会退回去。
- **固定收支**：房租、会员、工资、每周存一点。到日子自动记，没开机错过的会补上，同一天只记一次。
- **月底结余**：选一处，每月 1 号把上个月「收入减支出」划进去。是负数就不划。
- **导入账单**：支付宝和微信导出的 csv、xlsx。先预览再导入，重复导入不会重复记。

## 装起来

需要 [Node.js](https://nodejs.org/) 22.13 或更新的版本。

```powershell
git clone https://github.com/Tannaler/duo-ledger.git
cd duo-ledger
npm install
npm run build
npm start
```

浏览器打开 http://127.0.0.1:8799 。只想先看看样子，运行 `npm run demo`，它用的是另一份示例数据。

## 接上你的 Agent

Claude Code（路径换成你自己的）：

```powershell
claude mcp add duo-ledger -- node D:/duo-ledger/dist/server/stdio.js
```

其他支持 MCP 的客户端，在配置里加：

```json
{
  "mcpServers": {
    "duo-ledger": {
      "command": "node",
      "args": ["D:/duo-ledger/dist/server/stdio.js"],
      "env": { "LEDGER_AI": "小助手", "LEDGER_ME": "小鱼" }
    }
  }
}
```

网页和 Agent 可以同时开着，用的是同一份数据。只支持 HTTP 的客户端，可以连正在运行的 `http://127.0.0.1:8799/mcp`。

| 工具 | 用途 |
| --- | --- |
| `ledger_add` | 记一笔 |
| `ledger_look` | 查账，可以按日期、分类、关键词筛，也可以汇总 |
| `ledger_change` / `ledger_remove` | 改一笔、删一笔 |
| `ledger_money` | 手头资金：看、设余额、挪钱、设月底结余 |
| `ledger_repeat` | 固定收支：看、加、改、停 |
| `ledger_book` | 新开账本，改名字和预算 |

可以这样跟它说：

- 「固定存款 6000 是房租不能动，支付宝里能花的有 1200。」
- 「房租每月 1 号扣 2000。」
- 「猫这三个月花了多少？」

## 在手机上用

默认只有本机能打开。要让手机访问，必须先设密码：

```powershell
$env:LEDGER_HOST = "0.0.0.0"
$env:LEDGER_PASSWORD = "换成你自己的长密码"
npm start
```

手机连同一个 WiFi，打开 `http://电脑的局域网地址:8799`，用户名随便填。这样走的是不加密的 HTTP，只适合自己家里的网络。放到公网上，请在前面加一层带 HTTPS 的反向代理，并保留原来的 Host。HTTP 的 MCP 客户端带上请求头 `Authorization: Bearer 你的密码`。

## 设置

都是环境变量。

| 名字 | 默认 | 说明 |
| --- | --- | --- |
| `LEDGER_DATA` | 项目里的 `data/` | 数据放哪。网页和 Agent 要指向同一处 |
| `LEDGER_PORT` | `8799` | 网页端口 |
| `LEDGER_HOST` | `127.0.0.1` | 监听地址，改成别的就必须设密码 |
| `LEDGER_PASSWORD` | 空 | 网页和 HTTP MCP 的密码 |
| `LEDGER_AI` | `Agent` | Agent 的名字，它记的那几笔会标上「XX记的」。网页和 MCP 两边都要设 |
| `LEDGER_ME` | `用户` | 工具说明里怎么称呼你 |
| `TZ` | 系统时区 | 服务器在国外时设成 `Asia/Shanghai`，「今天」才对 |

**备份**：停掉网页和 Agent，再复制整个 `data/` 文件夹。

## 要知道的

- 手头资金是你自己报的数，不连银行，也不会真的转账。
- 自动记账要网页服务或 MCP 开着才会跑，都关着就等下次打开时补上。
- 目前只有人民币和中文界面。

测试：`npm test`。许可：ISC。
