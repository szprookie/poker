# 德州扑克 · 好友对战

支持 2–9 人在线对局，使用虚拟筹码。房主可以添加入门、业余、半职业、职业 2.0 和大师五档 AI。

![九人桌](test/table-desktop.png)

## 本机运行

使用 Node.js 24 和 npm，在项目目录中运行以下 PowerShell 命令。

```powershell
npm ci
$env:POKER_HOST = "127.0.0.1"
node server.js
```

打开 [本地牌桌](http://127.0.0.1:9000/)，输入昵称并创建房间。添加 AI 后点击「开始发牌」。可用环境变量 `PORT` 更换端口。

服务默认监听所有网络接口。房间码和昵称用于好友对局，请在受信任的环境中运行。服务端会在 `logs/` 写入牌局记录，这些记录不纳入版本控制。

## 测试

```sh
node test/poker_test.js
node test/ai_score_test.js
node test/strategy_test.js
node test/strategy_match.js 500 elite master
```

最后一条命令模拟大师与职业 2.0 单挑，每手重置为 100 个大盲，保留对手统计。
