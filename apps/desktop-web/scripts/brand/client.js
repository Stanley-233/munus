window.__ModuleLoader__.load({
  id: 'munus-workbench-brand',
  factory(require) {
    const { Fragment, createElement, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } = require('react')
    const { Menu, MenuItemButton, IconDownloadOutlineRegular, IconChevronsUpDownOutlineRegular, IconUserOutlineRegular, IconGlobeOutlineRegular } = require('@deepseek-ai/dsh-client-ui-primitives/client')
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
        const GITHUB_ISSUES_URL = 'https://github.com/Stanley-233/munus/issues'
        ctx.effect(() => {
          const nativeOpen = window.open.bind(window)
          window.open = (url, target, features) => {
            if (typeof url === 'string' && url.startsWith(`${GITHUB_ISSUES_URL}?`)) {
              return nativeOpen(GITHUB_ISSUES_URL, target, features)
            }
            return nativeOpen(url, target, features)
          }
          return () => { window.open = nativeOpen }
        })
        function register(name, render) {
          ctx.slots.inject(name, () => ctx.slots.register({ name, id: 'munus' }, render))
        }
        const HERO_HEADLINES = [
          '模联，始于我们',
          'A world in session.',
          'The world is still being written.',
          '此刻，世界在座',
          '让世界入席',
        ]
        let lastHeadlineIndex = -1
        function pickHeroHeadline() {
          let index = Math.floor(Math.random() * HERO_HEADLINES.length)
          if (HERO_HEADLINES.length > 1 && index === lastHeadlineIndex) {
            index = (index + 1 + Math.floor(Math.random() * (HERO_HEADLINES.length - 1))) % HERO_HEADLINES.length
          }
          lastHeadlineIndex = index
          return HERO_HEADLINES[index]
        }
        const mark = ({ size }) =>
          createElement('img', { src: '/munus.svg', alt: '', width: size, height: size, draggable: false })
        function HeroBrandMark({ size }) {
          const imgRef = useRef(null)
          const [headline] = useState(pickHeroHeadline)
          useLayoutEffect(() => {
            // DSH wraps slot occupants in a `display:contents` `[data-slot]` element;
            // walk upward from the mark to locate the sibling headline title group.
            let cursor = imgRef.current?.closest('[data-slot="conversation.hero.brand.mark"]') ?? imgRef.current
            let titleNode = null
            while (cursor && cursor.parentElement) {
              const sibling = cursor.nextElementSibling
              if (sibling?.firstElementChild) {
                titleNode = sibling.firstElementChild
                break
              }
              cursor = cursor.parentElement
            }
            if (!titleNode) return
            const sync = () => {
              if (titleNode.textContent !== headline) titleNode.textContent = headline
            }
            const observer = new MutationObserver(sync)
            observer.observe(titleNode, { childList: true, characterData: true, subtree: true })
            sync()
            return () => observer.disconnect()
          }, [headline])
          return createElement('img', { ref: imgRef, src: '/munus.svg', alt: '', width: size, height: size, draggable: false })
        }
        register('sidebar.brand.mark', mark)
        register('conversation.hero.brand.mark', HeroBrandMark)
        register('sidebar.brand.name', () => createElement('span', {
          className: 'munus-brand-wordmark',
          style: { fontFamily: "'Manrope', var(--munus-font-brand, sans-serif)", fontWeight: 800, letterSpacing: '-0.025em' },
        }, 'Munus'))
        const conference = window.munusConference
        register('sidebar.panellist.actions', function DesktopActions() {
          return createElement(Fragment, null,
            conference?.openServerSettings && createElement(MenuItemButton, {
              icon: createElement(IconGlobeOutlineRegular, { size: 16 }),
              onSelect: conference.openServerSettings,
            }, '会议服务器设置'),
            createElement(DesktopUpdateItem))
        })
        function DesktopUpdateItem() {
          const [state, setState] = useState(null)
          const [checked, setChecked] = useState(false)
          const [requestFailed, setRequestFailed] = useState(false)
          const pending = useRef(false)
          useEffect(() => {
            const controller = new AbortController()
            let timer
            async function refresh() {
              try {
                const response = await fetch('/_munus/updates', { signal: controller.signal })
                if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error()
                const snapshot = await response.json()
                if (snapshot.phase === 'unpackaged' || !snapshot.current) return
                if (!controller.signal.aborted) setState(snapshot)
              } catch { /* The local host may be restarting. */ }
              if (!controller.signal.aborted) timer = setTimeout(refresh, 1000)
            }
            void refresh()
            return () => { controller.abort(); clearTimeout(timer) }
          }, [])
          if (!state) return null
          const { phase, version, current, percent, error, startedAt } = state
          const elapsed = Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000))
          const duration = elapsed ? ` · ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}` : ''
          const labels = {
            idle: '检查更新', current: checked ? `已是最新版本 · ${current}` : `检查更新 · ${current}`, checking: '正在检查更新…',
            available: `下载更新 · ${version}`, downloading: `正在下载 · ${percent}%`,
            merging: `正在合并更新包${duration}`, verifying: `正在校验更新包${duration}`,
            ready: `重启并更新到 ${version}`, restarting: '正在重启…',
          }
          const retry = { check: '检查失败，重新检查', download: '下载失败，重新下载', restart: '重启失败，再试一次' }
          const action = phase === 'available' ? 'download' : phase === 'ready' ? 'restart' : 'check'
          return createElement(MenuItemButton, {
            separatorBefore: true, disabled: ['checking', 'downloading', 'merging', 'verifying', 'restarting'].includes(phase),
            icon: createElement(IconDownloadOutlineRegular, { size: 16 }),
            onSelect: async () => {
              if (pending.current) return
              pending.current = true
              setRequestFailed(false)
              try {
                const response = await fetch('/_munus/updates/' + action, { method: 'POST' })
                if (!response.ok) throw new Error()
                if (action === 'check') setChecked(true)
                setState(await response.json())
              } catch { setRequestFailed(true) }
              finally { pending.current = false }
            },
          }, requestFailed ? '连接失败，重新尝试' : (retry[error] ?? labels[phase]))
        }
        if (!conference) return
        function accountButton(wide, label, props) {
          return createElement('button', {
            type: 'button',
            className: 'munus-account-action',
            'data-collapsed': !wide,
            ...props,
          }, createElement(IconUserOutlineRegular, { size: 14 }),
          wide && createElement('span', null, label),
          wide && props['aria-haspopup'] && createElement(IconChevronsUpDownOutlineRegular, { size: 12, className: 'munus-account-chevron' }))
        }
        const logoutItem = {
          id: 'logout', label: '退出登录',
          icon: createElement('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
            strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
          createElement('path', { d: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4m7 14 5-5-5-5m5 5H9' })),
        }
        function AccountMenu({ wide, username }) {
          const [open, setOpen] = useState(false)
          const label = `账号 · ${username}`
          return createElement(Menu, {
            open, portal: true, autoFocus: true, side: 'top', align: 'start',
            className: 'munus-account-menu-anchor', items: [logoutItem],
            onClose: () => setOpen(false),
            onSelect: () => { setOpen(false); conference.logout() },
            anchor: accountButton(wide, username, {
              title: label, 'aria-label': label, 'aria-haspopup': 'menu', 'aria-expanded': open,
              onClick: () => setOpen(value => !value),
              onKeyDown: event => {
                if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); setOpen(true) }
              },
            }),
          })
        }
        function AccountAction({ wide }) {
          const state = useSyncExternalStore(conference.subscribe, conference.getSnapshot)
          return state ? createElement(AccountMenu, { key: state.username, wide, username: state.username })
            : accountButton(wide, '登录', { title: '登录 Munus', 'aria-label': '登录 Munus', onClick: conference.open })
        }
        register('sidebar.footer.action', AccountAction)
        ctx.inject(['layout'], scope => {
          const contentId = 'munus-conference-content'
          scope.slots.inject('main', () => scope.slots.register({ name: 'main', key: contentId }, () =>
            createElement('div', { className: 'munus-meeting-content-host', ref: conference.setMeetingContent })))
          register('shell.overlay', function MeetingLayoutAnchor({ usePanelInfo }) {
            const anchor = useRef(null)
            const active = usePanelInfo(info => info.activePanelId)
            useLayoutEffect(() => {
              // DSH owns the frame. Its center is the sibling immediately before
              // the marked right column, including when that column is collapsed.
              const frame = anchor.current.closest('[data-shell-overlay]').parentElement
              const center = frame.querySelector(':scope > [data-rightbar-col]')?.previousElementSibling
              if (center) return conference.attachLayout(center, business => scope.layout.selectPanel(business ? contentId : null))
            }, [])
            useLayoutEffect(() => {
              conference.setInChat(active === null)
              if (active === contentId && !conference.getSnapshot()) scope.layout.selectPanel(null)
            }, [active])
            return createElement('span', { hidden: true, ref: anchor })
          })
          function panel(id, label, order, Icon, allowed, open) {
            scope.slots.inject('main', () => scope.slots.register({ name: 'main', key: id }, function Launch() {
              useLayoutEffect(() => {
                scope.layout.selectPanel(null)
                if (allowed(conference.getSnapshot())) open()
              }, [])
              return null
            }))
            scope.slots.inject('sidebar.panellist', () => {
              let remove
              const sync = () => {
                if (allowed(conference.getSnapshot())) {
                  remove ??= scope.slots.register({ name: 'sidebar.panellist', id, label: () => label, order },
                    ({ size }) => createElement(Icon, { size }))
                } else if (remove) {
                  remove()
                  remove = undefined
                }
              }
              sync()
              const unsubscribe = conference.subscribe(sync)
              return () => { unsubscribe(); remove?.() }
            })
          }
          function ConferenceIcon({ size }) {
            const state = useSyncExternalStore(conference.subscribe, conference.getSnapshot)
            return createElement('span', { className: 'munus-conference-icon',
              title: state?.unread ? `会议消息 · ${state.unread} 条未读` : undefined },
              createElement(IconGlobeOutlineRegular, { size }),
              state?.unread > 0 && createElement('span', { className: 'meeting-unread-dot', 'aria-label': `${state.unread} 条未读`, role: 'img' }))
          }
          panel('munus-conference', '会议工作台', 20, ConferenceIcon, Boolean, conference.openConference)
        })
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
