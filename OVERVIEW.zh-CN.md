# Sidechat

Sidechat 就是在 Paseo 主 Agent 旁边加了一个小小的私密聊天框。你可以随时追问、解释一段选中的文字、讨论代码，又不会把主对话弄得很乱。

## 能做什么

- 在右侧提供一个类似 ChatGPT 的聊天窗口。
- 选中文字后直接提问，不用再输入斜杠命令。
- 每个 Paseo 工作区都有自己的一份历史记录，可以打开、重命名或删除以前的对话。
- 需要主 Agent 做事时，可以把任务直接交给它继续处理。

## 怎么使用

1. 从底部输入框、Sidechat 入口或 Sidechat 命令打开它。
2. 你可以问当前对话、代码、某个决定，或者刚才 Agent 说过的内容。
3. 在 Web 或桌面端选中 Agent 消息中的一段文字，然后点击选区旁边的 **Ask in Sidechat**。
4. 点击输入框这一行里的 **All sidechats**，就能找回当前工作区以前的侧边聊天。

你在 Sidechat 里问的问题会留在 Sidechat，不会把主对话弄得很长。

## 让主 Agent 接着做事

当你明确要求 Sidechat 让主 Agent 做事时，它会把任务直接发过去。比如你可以说“运行一下测试”“修好这个函数”或“继续刚才的修改”。整个过程会直接交给 Paseo 处理，不需要额外命令，也不会再弹一个确认框。

常见用法可以是这样。

- Sidechat 解释完失败函数后，让主 Agent 跑一遍测试。
- Sidechat 找到选中函数的问题后，让主 Agent 直接修复。
- 让主 Agent 继续完成 Sidechat 里讨论过的下一步。
- 让主 Agent 总结侧边讨论，并把已经确定的修改应用上去。

普通的解释和建议会继续留在 Sidechat 里。

## 远程模型和 Agent 类型

Sidechat 运行在安装插件的 Paseo 远程主机上。它使用的是远程主机上的会话、模型列表和登录状态，不会误用本地 Paseo 客户端的模型。

默认情况下，Sidechat 会跟随当前主 Agent 使用的远程模型。你也可以给每个主 Agent 单独保存一个 Sidechat 模型，选择列表只会显示这个 Agent 在远程主机上能用的模型。

目前支持这些 Agent 类型。

- Pi 使用远程 Pi 会话的私有副本。
- Claude Code 使用远程 Claude 会话的私有副本。
- omp 使用远程 omp 会话的私有副本。
- Codex 使用一个独立的远程 Codex 侧边会话，并沿用同一个模型服务和模型。

如果某种 Agent 暂时没有对应的 Sidechat 路径，Sidechat 会直接提示不支持，不会悄悄切换到 Pi 或其他模型服务。Sidechat 默认不会自己调用工具，远程模型服务自己的设置仍然会生效。

## 准备工作

- Paseo `0.22.1` 或更高版本。
- 已安装本插件的 Paseo 远程主机。
- 如果主 Agent 需要命令行工具，远程主机还需要安装对应工具并完成登录。目前支持 `pi`、`claude` 和 `omp`。
- 使用 Codex 时，远程主机需要能够创建后台侧边会话。

Sidechat 不需要单独的 token，会直接使用远程主机上已经配置好的模型服务登录信息。

Web 和桌面端可以在 Agent 消息中选中文字并打开操作菜单。iOS 和 Android 继续使用 Paseo 自己的选区菜单，因为当前公开插件 API 还不能往系统菜单里加自定义按钮。Sidechat 面板和历史记录需要 Paseo 的插件界面支持。

## 历史、数据和隐私

Sidechat 会把历史记录保存在远程 Paseo 主机的插件数据目录中。每个工作区都有自己独立的历史记录，里面会保存标题、模型信息、问题、回答，以及发给主 Agent 的任务。

默认保存位置如下。

```text
~/.paseo/plugin-data/paseo-sidechat/threads/
~/.paseo/paseo-sidechat.json
```

你的问题、选中文字和相关的远程 Agent 上下文会发送给选中的远程模型。如果你明确要求 Sidechat 委派任务，这个任务也会发送给当前主 Agent。

连续 30 天没有使用的对话会自动清理。每个工作区最多保留 100 个对话，优先删除最旧的已完成对话，正在运行的对话会保留。

## 限制

- 能不能使用，取决于远程主机上的模型服务、登录状态、会话文件和模型是否可用。
- OpenCode 目前还没有 Sidechat 路径。
- 远程模型服务可能会通过自己的设置额外提供工具或 MCP 集成。如果你需要更严格的隔离，请再检查远程模型服务的设置。
- 选区菜单目前只在 Web 和桌面端可用，移动端受 Paseo 原生选区菜单限制。

## 截图

![Sidechat 面板](assets/sidechat-panel.png)

![选中文字后在 Sidechat 中提问](assets/sidechat-selection.png)

![Sidechat 历史](assets/sidechat-history.png)
