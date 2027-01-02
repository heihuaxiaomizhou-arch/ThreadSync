# 隐私政策（Privacy Policy）

**适用扩展**：ThreadSync（会话轻刷新 · ChatGPT）  
**适用版本**：0.9.0
**最后更新**：2027-01-02

ThreadSync 是一款独立的第三方开源浏览器扩展，与 OpenAI 无隶属、赞助或合作关系。我们高度重视用户隐私，本政策依据扩展实际源码如实说明数据处理方式与权限用途。

---

## 1. 数据收集与存储原则

- **零收集、零上传**：本扩展不收集任何个人身份信息、账号凭证、浏览历史或聊天记录，也不会向开发者或任何第三方服务器发送任何数据。
- **不落盘、不持久化**：本扩展不使用 `chrome.storage`、`localStorage`、`IndexedDB` 或 Cookie 保存任何聊天内容、草稿或会话标识。
- **无统计与跟踪**：不含任何分析统计（Analytics）、遥测（Telemetry）、广告脚本或错误上报服务。
- **无远程代码**：所有执行逻辑均打包在扩展本地文件 `refresh.js` 中，不动态加载或执行任何远程 JavaScript 代码。
- **手动触发**：扩展在 chatgpt.com 的页面及内嵌框架加载时检查窗口宽度、是否嵌入及是否为独立网页应用（PWA）显示模式，按需显示按钮。它不定时请求会话数据。

---

## 2. 本页内存中的临时数据处理

仅当用户在普通会话中主动点击工具栏图标或页面内的「轻刷新」按钮时，扩展会在当前标签页的内存中临时读取以下信息，并在本次同步操作结束（通常数秒内）后立即释放：

1. **当前页面地址与会话 ID**（`location.href`、`location.pathname`）
   - **用途**：校验当前页面为普通的已有 ChatGPT 会话，定位与当前会话 ID 唯一匹配的前端缓存条目；必要时通过网页站内路由临时跳转到 `?messageId=<最新回复ID>` 并在核对后立即恢复原 URL。
2. **当前会话查询缓存数据与消息标识**（会话树中的 `conversation_id`、`current_node`、`mapping` 节点元数据、消息 ID、作者角色、完成状态及可见性标记，以及页面 DOM 中的 `data-turn-key`、`data-message-id`、`data-chatgpt-selection-message-id`、`data-dil-message-id` 与末条助手回复是否非空）
   - **用途**：调用 ChatGPT 网页自带的查询客户端（`refetchQueries`）刷新当前会话数据，识别当前分支最新一条已完成的助手回复标识，并与网页原生消息列表进行一致性核对。
   - **说明**：数据刷新请求由 ChatGPT 网页自身客户端直接与 ChatGPT 服务通信完成，扩展不拦截、不保存、也不转发聊天内容。
3. **阅读位置与侧栏滚动状态**（可见消息锚点位置、主滚动容器与侧栏导航滚动位置）
   - **用途**：在原生列表同步后尽量恢复用户原有的阅读位置与侧栏滚动位置。
4. **输入框纯文本草稿与附件存在性检查**（输入框 `innerText`/`value` 文本及表单中附件/文件元素检测）
   - **用途**：在同步前后仅于当前页面内存中进行字符串比对，以确认用户草稿未被网页状态更新影响；若检测到附件或不可编辑内容则立即暂停。扩展绝不修改、覆盖、保存、上传或自动提交用户输入内容。

---

## 3. 权限说明

- `https://chatgpt.com/*`：允许扩展在 ChatGPT 网页及其内置侧边栏框架中运行。页面初始化仅挂载按需显示的按钮和来源校验消息桥，不定时请求会话数据。
- **scripting**：用户点击工具栏图标且当前为主标签页时，在目标 ChatGPT 页面主环境中执行原生会话核对逻辑。
- **sidePanel**：提供扩展自带的 ChatGPT 侧边栏界面，支持在阅读 PDF 或其他网页时于右侧同步会话。
- **declarativeNetRequestWithHostAccess**：仅对本扩展自身侧边栏发起的 `chatgpt.com` `sub_frame` 请求移除阻止嵌入的响应头（`X-Frame-Options` / `Frame-Options` / `Content-Security-Policy`），不影响其他任何网站或主标签页。
- **contextMenus**：在扩展工具栏图标的右键菜单中提供「打开 ChatGPT 侧边栏」快捷入口。
- 扩展未申请读取全部网站或浏览历史的权限，不收集或上传任何数据。

---

## 4. 开源审查与联系方式

本扩展全部代码公开于 GitHub 仓库，任何用户均可审计源码：

- 仓库地址：<https://github.com/heihuaxiaomizhou-arch/ThreadSync>
- 问题反馈与隐私咨询：<https://github.com/heihuaxiaomizhou-arch/ThreadSync/issues>
