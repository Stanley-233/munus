import DefaultTheme, { useSidebar } from 'vitepress/theme'
import { computed, h, onMounted, provide } from 'vue'
import { _escapeHtml, dataSymbol, useData, useRoute, withBase, type DefaultTheme as Theme } from 'vitepress'
import { chapters } from '../manual'
import Screen from './Screen.vue'
import '@fontsource/manrope/800.css'
import '@fontsource-variable/noto-serif-sc'
import './style.css'

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('Screen', Screen)
  },
  Layout() {
    const route = useRoute()
    const path = route.path.replace(/\.html$/, '')
    const part = chapters.find(c => c.items.some(item => withBase(item.link) === path))
    return h(DefaultTheme.Layout, null, {
      'doc-before': () => part && h('div', { class: 'chapter-title' }, part.text),
    })
  },
  setup() {
    const data = useData()
    const { sidebar } = useSidebar()
    // 只把当前页的二级标题挂到对应文章下，切换文章时同步替换。
    const theme = computed(() => {
      const { relativePath, headers } = data.page.value
      if (!headers.length) return data.theme.value
      const path = '/' + relativePath.replace(/(^|\/)index\.md$|\.md$/, '$1')
      const sections = headers.map(({ title, slug }) => ({
        text: _escapeHtml(title),
        link: path + '#' + encodeURIComponent(slug),
      }))
      function withSections(item: Theme.SidebarItem): Theme.SidebarItem {
        if (item.link === path) return { ...item, collapsed: false, items: sections }
        return item.items ? { ...item, items: item.items.map(withSections) } : item
      }
      return {
        ...data.theme.value,
        sidebar: sidebar.value.map(withSections),
      }
    })
    provide(dataSymbol, { ...data, theme })

    onMounted(() => {
      const anchors: Record<string, string> = {
        install: '/guide/install.html', prepare: '/delegate/research.html', join: '/guide/join.html',
        chair: '/chair/', server: '/deployment/', help: '/guide/help.html',
      }
      const target = anchors[location.hash.slice(1)]
      if (target && location.pathname === withBase('/')) location.replace(withBase(target))
    })
  },
}
