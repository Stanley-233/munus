window.__ModuleLoader__.load({
  id: 'munus-workbench-brand',
  factory(require) {
    const { createElement, useLayoutEffect, useRef, useState, useSyncExternalStore } = require('react')
    const { Menu, IconChevronsUpDownOutlineRegular, IconUserOutlineRegular, IconSettingsOutlineRegular, IconGlobeOutlineRegular } = require('@deepseek-ai/dsh-client-ui-primitives/client')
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
          createElement('img', { src: '/munus.svg', alt: '', width: size, height: size, draggable: false })
        register('sidebar.brand.mark', mark)
        register('conversation.hero.brand.mark', mark)
        register('sidebar.brand.name', () => 'Munus')
        const conference = window.munusConference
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
          panel('munus-admin', '系统管理', 21, IconSettingsOutlineRegular, state => state?.isInstanceAdministrator, conference.openAdmin)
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
