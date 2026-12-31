// Invitations are capabilities. Keep them out of query strings, OAuth parameters,
// analytics and referrers. Only the explicit join submits a code to the server.
const root = '/api/rolling'
const base = 'https://newyear.rhee.life/rolling/'
const pending = 'rolling.afterSignIn'
const $ = id => document.getElementById(id)
const display = raw => raw.match(/.{4}/g).join('-')
const alert = (dialog, message = '') => dialog.querySelector('[role=alert]').textContent = message
const close = dialog => { if (dialog.open) dialog.close() }

function codeOf(raw) {
  let value = raw.trim()
  if (value.startsWith(base + '#join=')) value = value.slice(base.length + 6)
  value = value.toUpperCase().replace(/[ -]/g, '')
  return /^[A-HJ-NP-Z2-9]{16}$/.test(value) ? value : null
}

function target(hash) {
  if (['#boards','#join','#create'].includes(hash)) return hash
  if (/^#paper=[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(hash)) return hash
  if (hash.startsWith('#join=')) return '#join=' + (codeOf(hash.slice(6)) || '')
  return ''
}

export function friends({api, revision, switchPaper, toast}) {
  let current, action, afterLogin = '', next, request = 0, creating, listEpoch = 0
  let route = target(location.hash)
  const form = $('paperForm'), field = $('paperInput'), setup = $('setup'), shelf = $('shelf')
  const invite = $('invitation')
  const clearFragment = () => history.replaceState(null, '', '/rolling/' + (current ? '#paper=' + current.id : ''))
  function receive(hash) {
    route = target(hash)
    if (route && !route.startsWith('#paper=')) clearFragment()
  }
  receive(location.hash)
  function remember() {
    try {
      sessionStorage.removeItem(pending)
      const value = afterLogin || route
      if (value) sessionStorage.setItem(pending, JSON.stringify({value, expires:Date.now()+600000}))
      return true
    } catch { return false }
  }
  function restore() {
    try {
      const value = JSON.parse(sessionStorage.getItem(pending))
      sessionStorage.removeItem(pending)
      if (!route && value?.expires > Date.now()) receive(value.value)
    } catch {}
  }
  for (const el of document.querySelectorAll('a.login')) el.addEventListener('click', remember)
  $('access').addEventListener('close', () => { afterLogin = '' })

  function open(which) {
    close(shelf)
    close(setup)
    if (!revision()) {
      afterLogin = which
      $('access').showModal()
      return
    }
    if (which === '#boards') {
      $('paperList').replaceChildren()
      $('common').setAttribute('aria-current', String(!current))
      shelf.showModal()
      list()
      return
    }
    action = which === '#create' ? 'create' : 'join'
    const create = action === 'create'
    creating = crypto.randomUUID()
    alert(setup)
    $('setupTitle').textContent = create ? '내 롤링페이퍼 만들기' : '친구의 초대에 참여하기'
    $('explain').textContent = create
      ? '나와 초대받은 친구만 읽고 쓸 수 있어요. 만든 뒤 친구에게 보낼 코드와 링크가 나와요.'
      : '친구에게 받은 초대 코드나 링크를 붙여 넣으세요. 참여한 종이는 내 목록에서 다시 열 수 있어요.'
    $('inputLabel').textContent = create ? '종이 이름' : '초대 코드 또는 링크'
    field.maxLength = create ? 40 : 140
    field.placeholder = create ? '예) 우리 반의 2027' : 'XXXX-XXXX-XXXX-XXXX'
    field.value = ''
    if (which.startsWith('#join=')) {
      const code = codeOf(which.slice(6))
      if (code) field.value = display(code)
      else alert(setup,'초대 코드가 올바르지 않아요. 친구에게 다시 받아 주세요.')
    }
    $('submitPaper').textContent = create ? '만들기' : '참여하기'
    $('submitPaper').disabled = false
    setup.showModal()
    field.focus()
  }

  function handle(dialog, err) {
    if (err.message === '401') {
      close(dialog)
      $('access').showModal()
      return
    }
    alert(dialog, ({
      400:'입력한 내용을 다시 확인해 주세요.',
      404:'사용할 수 없는 초대예요. 친구에게 새 코드를 받아 주세요.',
      429:'요청이 많아요. 1분 뒤 다시 시도해 주세요.',
    })[err.message] || '연결이 불안정해요. 잠시 후 다시 시도해 주세요.')
  }
  async function list(before) {
    const epoch = ++listEpoch
    const expected = revision()
    alert(shelf)
    $('morePapers').hidden = true
    try {
      const data = await api(root + '/boards' + (before ? '?before=' + before : ''), 'GET', null, expected)
      if (epoch !== listEpoch || revision() !== expected || !shelf.open) return
      for (const item of data.papers) {
        const button = document.createElement('button')
        button.className = 'paper-item'
        const title = document.createElement('span'), badge = document.createElement('small')
        title.textContent = item.title
        badge.textContent = item.owner ? '내가 만든 종이' : '초대받은 종이'
        button.setAttribute('aria-current',String(item.id === current?.id))
        button.append(title, badge)
        button.onclick = () => { close(shelf); switchPaper(item.id) }
        $('paperList').append(button)
      }
      if (!data.papers.length && !before) {
        const empty = document.createElement('p')
        empty.textContent = '아직 내 종이가 없어요. 새로 만들거나 친구의 초대에 참여해 보세요.'
        $('paperList').append(empty)
      }
      next = data.next
      $('morePapers').hidden = !next
    } catch (e) { if (epoch === listEpoch && shelf.open) handle(shelf,e) }
  }

  function ticket() {
    if (!current?.owner || !current.code) return
    alert(invite)
    $('copied').textContent = ''
    $('invitePaper').textContent = current.title
    $('code').textContent = display(current.code)
    $('link').value = base + '#join=' + display(current.code)
    if (!invite.open) invite.showModal()
  }
  async function copy(link) {
    try {
      await navigator.clipboard.writeText(link ? $('link').value : $('code').textContent)
      $('copied').textContent = link ? '초대 링크를 복사했어요.' : '초대 코드를 복사했어요.'
    } catch {
      if (link) $('link').select()
      else getSelection().selectAllChildren($('code'))
      $('copied').textContent = '선택된 내용을 복사해 주세요.'
    }
  }
  function displayPaper(info) {
    current = info || null
    $('activePaper').textContent = current?.title || '모두의 종이'
    $('share').hidden = !current?.owner
    $('publicTitle').hidden = !!current
    $('personalTitle').hidden = !current
    $('personalTitle').textContent = current?.title || ''
    $('audience').textContent = current ? '우리끼리 읽는 종이 · 초대받은 친구만 볼 수 있어요.' : '새해를 맞는 우리에게, 빈자리에 한마디씩.'
    $('writeScope').textContent = (current ? '이 종이에 참여한 친구만 읽을 수 있어요.' : '모두에게 공개되는 종이예요.') + ' 실명이나 연락처는 적지 마세요.'
    if (invite.open) ticket()
  }
  $('rotate').onclick = async () => {
    if (!current?.owner || !confirm('기존 코드와 링크를 더 이상 쓸 수 없게 할까요? 이미 참여한 친구는 계속 이용할 수 있어요.')) return
    const id = current.id, expected = revision()
    $('rotate').disabled = true
    try {
      const result = await api(root + '/boards/' + id + '/invite','POST',null,expected)
      if (current?.id === id && expected === revision()) displayPaper(result)
    } catch(e) { if (invite.open) handle(invite, e) }
    finally { $('rotate').disabled = false }
  }
  $('link').onclick = () => $('link').select()
  $('copyLink').onclick = () => copy(true)
  $('copyCode').onclick = () => copy(false)
  $('share').onclick = ticket
  $('morePapers').onclick = () => list(next)
  $('boards').onclick = () => open('#boards')
  $('common').onclick = () => { close(shelf); switchPaper(null) }
  $('create').onclick = $('newPaper').onclick = () => open('#create')
  $('join').onclick = $('enterPaper').onclick = () => open('#join')
  form.onsubmit = async event => {
    event.preventDefault()
    if ($('submitPaper').disabled) return
    const create = action === 'create'
    const body = create ? {title:field.value.trim(), key:creating} : {code:codeOf(field.value)}
    if (create ? !body.title : !body.code) return alert(setup, create ? '종이 이름을 적어 주세요.' : '초대 코드 16자리 또는 링크를 확인해 주세요.')
    const expected = revision(), seq = ++request
    $('submitPaper').disabled = true
    try {
      const paper = await api(root + (create ? '/boards' : '/join'), 'POST', body, expected)
      if (seq !== request || !setup.open || revision() !== expected) return
      close(setup)
      if (!await switchPaper(paper.id)) return
      if (create && current?.id === paper.id) ticket()
      else toast('친구의 롤링페이퍼에 참여했어요.')
    } catch(e) { if (seq === request && setup.open) handle(setup, e) }
    finally { if (seq === request) $('submitPaper').disabled = false }
  }
  function reset() {
    request++
    listEpoch++
    current = null
    afterLogin = ''
    field.value = $('link').value = ''
    for (const id of ['code','invitePaper','paperList','copied']) $(id).replaceChildren()
    displayPaper(null)
  }
  function follow() {
    const which = route
    route = ''
    if (!which) return false
    if (which.startsWith('#paper=') && revision()) {
      switchPaper(which.slice(7))
      return true
    }
    open(which)
    return false
  }
  window.addEventListener('hashchange', () => {
    receive(location.hash)
    if (route) follow()
    else if (!location.hash) switchPaper(null)
  })
  return {reset, displayPaper, remember, restore, follow, hasTarget:() => !!route}
}
