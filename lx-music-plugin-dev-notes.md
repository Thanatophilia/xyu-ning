# 落雪音乐自定义音源插件开发笔记

> 面向小白：搞懂**落雪音乐（LX Music）播放器 ↔ 音源插件**之间到底怎么配合，以及怎么开始写自己的音源。
>
> 依据：落雪官方文档 `lx-music-doc/docs/mobile/custom-source.mdx` + 真实音源源码走读（墨澜 v2.3.5、星海 v2.3.15）。

---

## 1. 一句话结论

**落雪定义一套稳定的脚本接口，音源插件是"适配这套接口的小 JS 文件"。**

播放器（宿主）负责：UI、搜歌、榜单、播放、歌词同步、持久化。
音源脚本只负责一件事：当宿主问"这首歌的播放地址/歌词/封面是什么"时，去对应平台解析出来，返回给宿主。

两边通过**事件收发**通信，互不感知对方实现。

---

## 2. 接口契约总览（官方）

脚本是 ES6+ JavaScript，UTF-8，一个 `.js` 文件。

### 2.1 头部注释（脚本的"身份证"，宿主加载时解析）

```js
/**
 * @name 我的音乐源
 * @description 这是一个测试源
 * @version 1.0.0
 * @author 我
 * @homepage https://example.com
 */
```

- `@name`：必需，≤24 字符
- `@description / @version / @author / @homepage`：可选
- 优势：除了官方字段，**可以自己加任意字段**（如 `@tx_cookie`），脚本里再自己正则解析 —— 星海/墨澜都这么干。

### 2.2 拿宿主 API 的门把手

```js
const { EVENT_NAMES, request, on, send } = globalThis.lx
```

`globalThis.lx` 是宿主注入的对象：
- `EVENT_NAMES`：事件名常量（`inited` / `request` / `updateAlert`）
- `on(event, handler)`：注册事件。**回调必须返回 Promise**
- `send(event, data)`：向宿主发事件
- `request(url, options, callback)`：发不受跨域限制的 HTTP 请求，返回一个可"取消请求"的函数
- `utils`：`buffer` / `crypto`(aes/md5/rsa/randomBytes) 等工具
- `currentScriptInfo`：当前脚本头部解析出的信息（name/version/…）
- `env`：`mobile`（移动版固定）
- `version`：API 版本号

---

## 3. 最小可运行音源（官方极简示例改）

```js
/**
 * @name 极简假音源
 * @description 用来练手：固定返回一个测试音频地址
 * @version 0.1.0
 * @author you
 */

const { EVENT_NAMES, request, on, send } = globalThis.lx

// 注册宿主请求事件：被调用时必须返回 Promise
on(EVENT_NAMES.request, ({ source, action, info }) => {
  switch (action) {
    case 'musicUrl':
      // 这里去解析真实播放地址（真实源会调 request() 访问音乐平台）
      return Promise.resolve({
        url: 'https://example.com/test.mp3'   // 占位，实际替换为真实音频 URL
      })
    case 'lyric':
      return Promise.resolve({ lyric: '', tlyric: '' })
    case 'pic':
      return Promise.resolve('https://example.com/cover.jpg')
    default:
      return Promise.reject('不支持的 action: ' + action)
  }
})

// 初始化完成，向宿主"报名"：声明我支持哪些源、哪些能力
send(EVENT_NAMES.inited, {
  sources: {
    local: {
      name: '本地音乐',
      type: 'music',
      actions: ['musicUrl', 'lyric', 'pic'],  // 非 local 源一般只 ['musicUrl']
      qualitys: [],                            // local 传空即可
    },
  },
})
```

> 提示：把这段存成 `.js`，在落雪里"导入音源"加载。改 URL 段，就能把这个骨架改成真实源。

---

## 4. 事件详表

### `inited`（脚本 → 宿主，必须最后发）
脚本初始化完后发，内容 `{ sources, openDevTools? }`。**发之前脚本若抛错，判定加载失败。**

`sources` 对象的 key（源）：
- 标准值：`kw`(酷我) / `kg`(酷狗) / `tx`(腾讯QQ) / `wy`(网易云) / `mg`(咪咕) / `local`(本地)
- 非标准值也**可以**（如星海用的 `qs`=汽水），只要宿主和脚本都在自己界面里支持
- 真实源里，`tx→QQ音乐` 等命名映射由脚本自己定义

每个源的结构：
```js
sources.tx = {
  name: 'QQ音乐',                    // 显示名
  type: 'music',                     // 固定 'music'
  actions: ['musicUrl'],             // local 可为 ['musicUrl','lyric','pic']
  qualitys: ['128k','320k','flac'],  // 有效值 ['128k','320k','flac','flac24bit']
}
```

### `request`（宿主 → 脚本）
`on(EVENT_NAMES.request, ({ source, action, info }) => Promise)`

| action | info | 返回 |
|---|---|---|
| `musicUrl` | `{ type, musicInfo }` | HTTP 音频 URL |
| `lyric`（local） | `{ musicInfo }` | `{ lyric, tlyric?, rlyric?, lxlyric? }` |
| `pic`（local） | `{ musicInfo }` | HTTP 封面图片 URL |

`info.type`：`128k / 320k / flac / flac24bit`（local 时为 null）
`info.musicInfo`：歌曲信息（id、名字等）

### `updateAlert`（脚本 → 宿主，每次运行最多一次）
脚本主动弹更新提示：`send(EVENT_NAMES.updateAlert, { log, updateUrl })`

---

## 5. 真实源剖析：墨澜 vs 星海

两份都是标准接口，差异全在脚本内部逻辑。

### 墨澜 v2.3.5 —— "平台逆向 + 多后端兜底"
- 用 `@tx_cookie`、`@wy_cookie` 头部字段，正则解析读 cookie
- 每个平台配**多个 backend**，`for(...backends)` 挨个 try，全失败才报错
- sources：`tx/wy/kw/kg/mg/qs`，actions 只 `['musicUrl']`

### 星海 v2.3.15 —— "聚合解析服务客户端 + 自更新"
- 不直接逆向平台，而是内置多个**第三方解析 API**（`yy.zddyr.top`、`api.chksz.com` 等）当地址，当这些服务的**客户端**
- 顶部一大段"用户配置区域"常量（`KW_DECRYPT_PROXY`、`CHKSZ_CONFIG`…）
- `actions: ['musicUrl','lyric','pic']`，更完整
- 增设 `checkUpdate()`：启动后请求远端版本，用 `updateAlert` 弹更新窗
- `inited` 放在 async-IIFE 里，先做完异步初始化（deviceId/header/token）再发

**共同点（接口层）**：都是 `const { ... } = globalThis.lx` → `on(request)` 处理 → `send(inited)` 报名。两种 950 行的工程和 20 行极简示例，**接口写法一模一样**。

---

## 6. 给你的自研路线建议

1. **先跑通极简假源**（第 3 节）——确认接口长什么样
2. **精读一份可读源**（墨澜）——看真实解析怎么写
3. **理解"脚本 ≠ 逆向"**——很多源其实是"解析服务客户端"，成本低很多
4. **想扩展能力** → 加 `lyric`/`pic` action；加自定义头部字段存密钥；加 `updateAlert` 自更新
5. 兼容落雪源的播放器 = 在宿主端实现同样的 `globalThis.lx` + `inited/request` 事件契约

---

### 参考链接
- 移动端项目：https://github.com/lyswhut/lx-music-mobile
- 官方音源文档：https://lyswhut.github.io/lx-music-doc/mobile/custom-source
- 音源示例合集：https://github.com/lyswhut/lx-music-source