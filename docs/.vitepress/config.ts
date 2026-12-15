import { sidebar } from './manual'
import { defineConfig } from 'vitepress'

const repo = 'https://github.com/Stanley-233/munus'
const base = '/munus/'

export default defineConfig({
  title: 'Munus',
  description: '以古巴导弹危机为例，学习在 Munus 中编排回合、提交指令和分发非对称消息。',
  lang: 'zh-CN',
  markdown: {
    headers: { level: [2] },
    config(md) {
      md.core.ruler.after('inline', 'manual-brackets', state => {
        for (const token of state.tokens) {
          for (const child of token.children ?? []) {
            if (child.type === 'text') child.content = child.content.replaceAll('\u300c', '【').replaceAll('\u300d', '】')
          }
        }
      })
    },
  },
  base,
  head: [['link', { rel: 'icon', href: base + 'munus.svg' }]],
  srcExclude: ['_downloads.md', '_server-downloads.md'],
  themeConfig: {
    logo: '/munus.svg',
    nav: [
      { text: '开始使用', link: '/guide/install', activeMatch: '^/guide/(?!server$)' },
      { text: '代表', link: '/delegate/', activeMatch: '^/delegate/' },
      { text: '学团', link: '/chair/', activeMatch: '^/chair/' },
      { text: '插件', link: '/plugins/registration/', activeMatch: '^/plugins/' },
      { text: '部署与开发', link: '/deployment/', activeMatch: '^/((deployment|admin|development|api)/|guide/server$)' },
      { text: '关于', link: '/about/', activeMatch: '^/(about/|changelog$)' },
    ],
    sidebar,
    aside: false,
    externalLinkIcon: false,
    search: { provider: 'local', options: {
      miniSearch: { options: {
        tokenize: (text: string) => Array.from(new Intl.Segmenter('zh-CN', { granularity: 'word' }).segment(text))
          .filter(s => s.isWordLike).map(s => s.segment),
      } },
      translations: {
        button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
        modal: { noResultsText: '没有找到相关内容', resetButtonTitle: '清空搜索',
          footer: { selectText: '选择', navigateText: '切换', closeText: '关闭' } },
      },
    } },
    socialLinks: [{ icon: 'github', link: repo }],
    outline: { label: '本页目录', level: [2, 3] },
    docFooter: { prev: '上一篇', next: '下一篇' },
    sidebarMenuLabel: '目录',
    returnToTopLabel: '回到顶部',
    darkModeSwitchLabel: '外观',
  },
})
