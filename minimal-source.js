/**
 * @name 极简假音源
 * @description 练手用：固定返回一个测试音频地址
 * @version 0.1.0
 * @author you
 */

const { EVENT_NAMES, request, on, send } = globalThis.lx

// 注册宿主请求事件：被调用时必须返回 Promise
on(EVENT_NAMES.request, ({ source, action, info }) => {
  switch (action) {
    case 'musicUrl':
      // 真实源会在这里调 request() 访问音乐平台解析 URL；
      // 这里用一个公开的测试音频地址占位。
      return Promise.resolve({
        url: 'https://download.samplelib.com/mp3/sample-3s.mp3',
      })
    case 'lyric':
      return Promise.resolve({ lyric: '', tlyric: '' })
    case 'pic':
      return Promise.resolve('')
    default:
      return Promise.reject('不支持的 action: ' + action)
  }
})

// 初始化完成，向宿主"报名"：声明支持哪些源、哪些能力
send(EVENT_NAMES.inited, {
  sources: {
    local: {
      name: '本地音乐',
      type: 'music',
      actions: ['musicUrl', 'lyric', 'pic'], // 非 local 源一般只 ['musicUrl']
      qualitys: [], // local 传空数组即可
    },
  },
})