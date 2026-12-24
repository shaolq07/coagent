'use strict'
const $ = (q) => document.querySelector(q)
const $$ = (q) => [...document.querySelectorAll(q)]
const theme = $('.theme')
function applyTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  theme.setAttribute('aria-label', dark ? '切换到浅色' : '切换到深色')
}
applyTheme(document.documentElement.dataset.theme === 'dark')
theme.onclick = () => {
  const dark = document.documentElement.dataset.theme !== 'dark'
  applyTheme(dark)
  try {
    localStorage.setItem('coagent-site-theme', dark ? 'dark' : 'light')
  } catch {}
}
const toggle = $('.menu')
function menu(open) {
  toggle.setAttribute('aria-expanded', String(open))
  toggle.setAttribute('aria-label', open ? '关闭导航' : '打开导航')
  $('.bar').classList.toggle('showNav', open)
}
toggle.onclick = () => menu(toggle.getAttribute('aria-expanded') !== 'true')
document.addEventListener('click', (e) => {
  if (!e.target.closest('.menu')) menu(false)
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
    menu(false)
    toggle.focus()
  }
})

const roles = {
  codex: [
    'Codex',
    '帮我复核这次改动。',
    '列名和金额格式都符合约定。还有一处边界情况，导出空账单时也应该保留标题行。',
  ],
  dsh: [
    'DeepSeek Harness',
    '按刚才的约定列两项测试。',
    '第一项，空账单导出的 CSV 只含标题行。第二项，金额 6.5 导出为 6.50，保留末尾的零。',
  ],
  antigravity: [
    'Antigravity',
    '写一段给用户的更新说明。',
    '现在可以把账单导出为 CSV 了。打开文件就能看到每列的名称，所有金额都保留两位小数，方便对账。',
  ],
}
const reduce = matchMedia('(prefers-reduced-motion: reduce)')
for (const btn of $$('.roles button'))
  btn.onclick = () => {
    const id = btn.dataset.role
    for (const b of $$('.roles button')) b.setAttribute('aria-pressed', String(b === btn))
    const [name, question, answer] = roles[id]
    const mention = document.createElement('strong')
    mention.textContent = '@' + name
    $('.turn .question').replaceChildren(mention, ' ' + question)
    $('.reply img').src = 'assets/' + id + '.svg'
    $('.reply span').textContent = name
    $('.reply p').textContent = answer
    if (!reduce.matches)
      $('.turn').animate(
        [
          { opacity: 0.36, transform: 'translateY(4px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 340, easing: 'ease-out' },
      )
  }
let kind = 'all',
  expanded = false
const list = $$('.agentGrid li'),
  search = $('#searchBox'),
  expand = $('#expand')
function filter() {
  const term = search.value.trim().replace(/^@/, '').toLowerCase().replaceAll(' ', '')
  const matches = list.filter(
    (li) =>
      (li.dataset.keys + li.querySelector('strong').textContent)
        .toLowerCase()
        .replaceAll(' ', '')
        .includes(term) &&
      (kind === 'all' || li.dataset[kind] === 'true'),
  )
  const limited = !term && kind === 'all' && !expanded
  for (const li of list) li.hidden = !matches.includes(li) || (limited && matches.indexOf(li) >= 6)
  $('#count').textContent = matches.length
    ? '显示 ' + (limited ? Math.min(6, matches.length) : matches.length) + ' / ' + matches.length + ' 个'
    : '没有找到匹配项，试试其他名称或筛选条件。'
  expand.hidden = !!term || kind !== 'all' || matches.length <= 6
  expand.firstChild.nodeValue = expanded ? '收起列表 ' : '展开全部 '
  expand.setAttribute('aria-expanded', String(expanded))
}
expand.onclick = () => {
  expanded = !expanded
  filter()
  if (!expanded) $('#agents').scrollIntoView()
}
for (const button of $$('.filters button'))
  button.onclick = () => {
    kind = button.dataset.kind
    for (const b of $$('.filters button')) b.setAttribute('aria-pressed', String(button === b))
    expanded = false
    filter()
  }
search.oninput = filter
filter()
const zoom = $('#zoom')
$('.product').onclick = () => {
  zoom.querySelector('img').src = $(
    '.product .' + (document.documentElement.dataset.theme === 'dark' ? 'night' : 'day'),
  ).src
  zoom.showModal()
}
document.querySelector('.directoryShot').onclick = () => {
  zoom.querySelector('img').src = $('.directoryShot img').src
  zoom.showModal()
}
zoom.onclick = (e) => {
  if (e.target === zoom) zoom.close()
}

// The same family of fine connection lines that runs through the desktop map.
for (let i = 0; i < 26; i++) {
  const f = i / 25,
    curve = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  curve.setAttribute(
    'd',
    'M-210 494 C-70 ' +
      (451 + f * 103) +
      ' 64 ' +
      (294 + f * 170) +
      ' 370 ' +
      (322 + f * 46) +
      ' S820 ' +
      (586 - f * 410) +
      ' 1210 ' +
      (126 + f * 180),
  )
  $('.traces').append(curve)
}

// Carry the desktop's slowly moving, low-resolution colour field into the mast.
function paint() {
  const canvas = $('#field')
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { width: w, height: h } = canvas
  const night = document.documentElement.dataset.theme === 'dark'
  ctx.clearRect(0, 0, w, h)
  const washes = night
    ? [
        [0.2, 0.8, 0.39, '#161838'],
        [0.78, 0.08, 0.43, '#3a2766'],
        [0.7, 0.58, 0.58, '#272550'],
        [0.75, 0.81, 0.37, '#10446c'],
      ]
    : [
        [0.08, 0.06, 0.36, '#e1e7ff'],
        [0.3, 0.85, 0.39, '#fbf6ff'],
        [0.92, 0.18, 0.41, '#eee2ff'],
        [0.95, 0.59, 0.49, '#c7d3ff'],
        [0.72, 0.84, 0.41, '#ccedff'],
      ]
  ctx.save()
  ctx.scale(w, h)
  for (const [x, y, r, color] of washes) {
    const fill = ctx.createRadialGradient(x, y, 0, x, y, r)
    fill.addColorStop(0, color)
    fill.addColorStop(1, color + '00')
    ctx.fillStyle = fill
    ctx.fillRect(0, 0, 1, 1)
  }
  ctx.restore()
}
new MutationObserver(paint).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['data-theme'],
})
paint()

if ('IntersectionObserver' in window && !reduce.matches) {
  const arrival = new IntersectionObserver(
    (items) => {
      for (const it of items)
        if (it.isIntersecting) {
          it.target.classList.add('arrived')
          arrival.unobserve(it.target)
        }
    },
    { threshold: 0.08 },
  )
  for (const part of $$('.chapter, .stage, .spread, .guide, .product, .faq h2, .end')) arrival.observe(part)
}
