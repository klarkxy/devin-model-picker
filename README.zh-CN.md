# Devin Model Picker

[English](./README.md) | **简体中文**

为 **Devin 桌面版**接入 OpenAI / Anthropic 兼容 **BYOK** 模型，提供高效的**视觉卡片选择器**，并支持在 **Fusion** 模式中自由搭配 **主模型 + 辅助模型** 组合。

![Devin Model Picker 卡片选择器（深色主题）](./docs/images/picker-single-dark.png)

## 核心功能

- **视觉卡片选择器** — 自动跟随 Devin 明暗主题，支持搜索筛选、卡片内切换推理强度（`Off` / `Min` / `L` / `M` / `H` / `xH` / `Max`）与特性开关（`Fast`、`1M`），并展示 Devin 原生价格与倍率标记。
- **内置 BYOK 供应商管理** — 在**「供应商」**标签页填写 API 地址与 Key，自动识别 OpenAI Chat / OpenAI Responses / Anthropic 格式并合并 `models.dev` 元数据。
- **自由 Fusion 组合** — 在**主模型（Lead）**与**辅助模型（Sidekick）**之间自由混搭 Devin 原生模型与 BYOK 模型，并标记官方推荐组合。
- **个性化排序与兜底** — 三区拖拽排序/交换、收藏置顶（`★`）、自定义别名、一键复制模型 ID，以及 `Alt + 点击` 或**经典选择器**回退。
- **本地优先与自动更新** — BYOK 请求经本地回环代理（`127.0.0.1:39852`）转发，密钥仅存本机；每 6 小时检查 GitHub Releases 自动更新 `.vsix`。

## 安装

1. 前往 [GitHub Releases](https://github.com/klarkxy/devin-model-picker/releases/latest) 下载最新版 `.vsix`。
2. 在 **Devin Desktop** 打开 **Extensions**（`Ctrl+Shift+X` / `Cmd+Shift+X`）→ `...` → **Install from VSIX…**。
3. 按提示重载窗口使卡片选择器脚本生效。

> 插件仅向 `workbench.html` 注入一条 `<script>` 并更新 `product.json` 校验和；Devin 升级后自动重新注入，停用或卸载时完整还原。

## 使用说明

### 单模型选择与卡片管理

点击输入框底部模型按钮打开卡片网格，直接打字即可过滤（`Esc` 清空/关闭，`Enter` 选中首项），在卡片内直接切换推理强度、变体开关或右上角供应商胶囊。

![单模型选择器浅色主题与供应商下拉](./docs/images/picker-single-light.png)

右键任意卡片可收藏、重命名、复制模型 ID 或跳转到供应商管理；拖拽至卡片左右边缘插入排序、拖至中部互换位置。

![卡片右键菜单](./docs/images/picker-context-menu.png)

### BYOK 供应商

切换到**「供应商」**标签页点击 **`+ 添加供应商`** 填写 API 地址与密钥，可逐个或批量启停模型、手动覆写接口格式，也可隐藏不常用的 Devin 内置模型。

![供应商标签页](./docs/images/picker-providers.png)

### Fusion 组合

切换到 **Fusion** 标签页，在统一卡片中分别选择**主模型**与**辅助模型**后点击 **`使用此组合`**。新启用的 BYOK 模型会在新会话中立即生效。

![Fusion 主辅模型搭配](./docs/images/picker-fusion.png)

## 命令

| 命令 | 说明 |
|---|---|
| `Model Picker：设置` | 打开完整设置面板（也可从状态栏点击打开） |
| `Model Picker：检查更新` | 检查 GitHub Releases 是否有新版 `.vsix` |
| `Model Picker：重新注入选择器` | 重新应用 `workbench.html` 卡片选择器注入 |
| `Model Picker：停用并恢复` | 停止代理钩子、恢复 `devin.acp.agentEnv` 并移除注入 |

## 开发与测试

依赖 Node.js 内置 `node:test`（零运行时依赖、无需构建步骤）：

```bash
npm test          # 运行单元测试与不变量检查
npm run package   # 打包 devin-model-picker-<version>.vsix
```

## License

[MIT](./LICENSE) · [第三方声明](./THIRD_PARTY_NOTICES.md)
