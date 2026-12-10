window.__ModuleLoader__.load({
  id: 'munus-workbench-brand',
  factory(require) {
    const { createElement, useSyncExternalStore } = require('react')
    return {
      inject: ['slots'],
      apply(ctx) {
        // The distributed DSH layout writes its build-time brand after every session change.
        const title = document.querySelector('title')
        const syncTitle = () => {
          const next = document.title.replace(/(^| — )DeepSeek Harness$/, '$1Munus')
          if (next !== document.title) document.title = next
        }
        if (title) ctx.effect(() => {
          const observer = new MutationObserver(syncTitle)
          observer.observe(title, { childList: true, characterData: true, subtree: true })
          syncTitle()
          return () => observer.disconnect()
        })
        function register(name, render) {
          ctx.slots.inject(name, () => ctx.slots.register({ name, id: 'munus' }, render))
        }
        const mark = ({ size }) =>
          createElement('img', { src: '/munus.svg', alt: '', width: size, height: size })
        register('sidebar.brand.mark', mark)
        register('conversation.hero.brand.mark', mark)
        register('sidebar.brand.name', () => 'Munus')
        const conference = window.munusConference
        if (!conference) return
        function AccountAction({ wide }) {
          const state = useSyncExternalStore(conference.subscribe, conference.getSnapshot)
          const label = state ? (state.workspace?.name ?? '会议工作区') : '登录'
          return createElement('button', {
            type: 'button',
            className: 'munus-account-action',
            onClick: conference.open,
            title: state ? `会议与账号 · ${state.username}` : '登录 Munus',
            'aria-label': state ? `会议与账号 · ${label}` : '登录 Munus',
          }, createElement('svg', { width: 17, height: 17, viewBox: '0 0 24 24',
            fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, 'aria-hidden': true },
          createElement('circle', { cx: 12, cy: 8, r: 3.5 }),
          createElement('path', { d: 'M4.5 20a7.5 7.5 0 0 1 15 0', strokeLinecap: 'round' })),
          wide && createElement('span', null, label))
        }
        register('sidebar.footer.action', AccountAction)
        ctx.inject(['inputTriggers'], scope => {
          const source = {
            trigger: '@',
            name: '会议',
            showGroupTitle: false,
            async candidates(_session, { query, quoted, drilled }) {
              const ws = conference.getSnapshot()?.workspace
              if (!ws || quoted || drilled || !(`会议 ${ws.name}`).toLocaleLowerCase().includes(query.toLocaleLowerCase())) return []
              return [{ name: '会议', label: ws.name, description: ws.role, value: ws.id }]
            },
            onPick({ candidate }) {
              const ws = conference.getSnapshot()?.workspace
              if (ws && ws.id === candidate.value) return { text: `会议「${ws.name}」（我的角色：${ws.role}） ` }
            },
          }
          scope.effect(() => {
            let unregister
            let workspace
            const sync = () => {
              const next = conference.getSnapshot()?.workspace
              if (next === workspace) return
              unregister?.()
              workspace = next
              unregister = next ? scope.inputTriggers.registerSource(source) : undefined
            }
            sync()
            const unsubscribe = conference.subscribe(sync)
            return () => { unsubscribe(); unregister?.() }
          })
        })
      },
    }
  },
})
