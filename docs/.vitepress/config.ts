import { defineConfig } from 'vitepress'

const repo = 'https://github.com/Stanley-233/munus'
const base = '/munus/'

export default defineConfig({
  title: 'Munus',
  description: '以古巴导弹危机为例，学习在 Munus 中编排回合、提交指令和分发非对称消息。',
  lang: 'zh-CN',
  base,
  head: [['link', { rel: 'icon', href: base + 'munus.svg' }]],
  srcExclude: ['_downloads.md'],
  themeConfig: {
    logo: '/munus.svg',
    nav: [
      { text: '使用指南', link: '/guide/install' },
      { text: '服务部署', link: '/deployment/' },
      { text: 'API 参考', link: '/api/' },
      { text: '更新日志', link: '/changelog' },
    ],
    sidebar: [
      { text: '开始使用', items: [
        { text: '下载与安装', link: '/guide/install' },
        { text: '跟着示例走一回合', link: '/guide/first-round' },
        { text: '会前准备', link: '/assistant/' },
        { text: '更新与常见问题', link: '/guide/help' },
      ] },
      { text: '会议工作台', items: [
        { text: '代表参会', link: '/delegate/' },
        { text: '学团办会', link: '/chair/' },
        { text: '系统管理', link: '/admin/' },
      ] },
      { text: '部署与开发', items: [
        { text: '部署会议服务', link: '/deployment/' },
        { text: '本地开发', link: '/development/' },
        { text: 'API 参考', link: '/api/' },
        { text: '更新日志', link: '/changelog' },
      ] },
    ],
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
    editLink: { pattern: repo + '/edit/main/docs/:path', text: '在 GitHub 上编辑此页' },
    footer: { message: 'Munus · 模拟联合国工作台' },
  },
})
