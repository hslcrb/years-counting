const form = document.querySelector('#rights')
const field = form.querySelector('textarea')
const button = form.querySelector('button')
const state = document.querySelector('#response')
let draft
form.onsubmit = async event => {
  event.preventDefault()
  if (button.disabled) return
  const question = field.value.trim()
  if (!question || [...question].length > 300) {
    state.textContent = '문의 내용을 1~300자로 입력해 주세요.'
    field.focus()
    return
  }
  if (draft?.question !== question) draft = { id: crypto.randomUUID(), question }
  field.readOnly = button.disabled = true
  state.textContent = '접수 중…'
  try {
    const response = await fetch('/api/asked/support', {
      method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(draft), signal: AbortSignal.timeout(12000),
    })
    const data = await response.json()
    if (!response.ok || !data.ok || data.id !== draft.id) {
      state.textContent = data.message || '접수하지 못했어요. 이메일로도 문의할 수 있어요.'
      return
    }
    state.textContent = '운영자에게 비공개로 보냈어요.\n접수 번호 ' + data.id
    field.value = ''
    draft = null
  } catch {
    state.textContent = '접수 여부를 확인할 수 없어요. 같은 내용으로 다시 시도하거나 이메일로 문의해 주세요.'
  } finally {
    field.readOnly = button.disabled = false
  }
}
