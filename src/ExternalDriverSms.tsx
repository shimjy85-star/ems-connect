import { useEffect, useRef, useState, type FormEvent } from 'react'
import { supabase } from './lib/supabase'

type Driver = { id: string; name: string; company: string; phone: string; note: string; updated_at: string }
type Draft = { name: string; company: string; phone: string; note: string }
type PhoneContact = { name?: string[]; tel?: string[] }
type ContactsNavigator = Navigator & {
  contacts?: { select: (fields: ('name' | 'tel')[], options: { multiple: boolean }) => Promise<PhoneContact[]> }
}
const mobilePhone = /^01[016789][0-9]{7,8}$/
function normalizePhone(value: string) {
  return value.trim().replace(/[\s().-]/g, '').replace(/^(?:\+82|0082)0?(?=1)/, '0')
}

const empty: Draft = { name: '', company: '', phone: '', note: '' }
type Reservation = {
  id: string; hospital_id: string; scheduled_at: string; departure_address: string; destination_address: string;
  requested_note: string | null; trip_type: string | null; waiting_required: boolean | null; waiting_minutes: number | null;
}
function dispatchMessage(r: Reservation, hospital: string) {
  return [
    '[EMS CONNECT 이송 요청]', `요청 병원: ${hospital}`,
    `출발 일시: ${new Date(r.scheduled_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`,
    `출발지: ${r.departure_address}`, `목적지: ${r.destination_address}`,
    `운행: ${r.trip_type === 'round_trip' ? '왕복' : r.trip_type === 'one_way' ? '편도' : '확인 필요'}`,
    `현장 대기: ${r.waiting_required ? `${r.waiting_minutes ?? 0}분` : r.waiting_required === false ? '없음' : '확인 필요'}`,
    r.requested_note?.trim() || '추가 요청 없음',
  ].join('\n')
}

export function ExternalDriverSms({ reservationId, hospitals, onClose }: { reservationId: string | null; hospitals: Record<string, string>; onClose: () => void }) {
  const panel = useRef<HTMLElement>(null)
  useEffect(() => { panel.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); panel.current?.focus({ preventScroll: true }) }, [])
  const [drivers, setDrivers] = useState<Driver[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Driver | null>(null)
  const [draft, setDraft] = useState<Draft>(empty)
  const [contactPhones, setContactPhones] = useState<string[]>([])
  const [pickingContact, setPickingContact] = useState(false)
  const [removing, setRemoving] = useState<Driver | null>(null)
  const [preview, setPreview] = useState<{ driver: Driver; body: string } | null>(null)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      if (!supabase) return
      setLoading(true)
      const all: Driver[] = []
      try {
        for (let offset = 0; ; offset += 1000) {
          const result = await supabase.from('external_drivers').select('id,name,company,phone,note,updated_at').eq('is_active', true).order('name').order('id').range(offset, offset + 999)
          if (result.error) throw result.error
          all.push(...result.data)
          if (result.data.length < 1000) break
        }
        if (active) { setDrivers(all); setError('') }
      } catch { if (active) setError('기사 목록을 불러오지 못했습니다. 다시 불러오기를 눌러 주세요.') }
      finally { if (active) setLoading(false) }
    }
    void load()
    return () => { active = false }
  }, [revision])

  const contacts = (navigator as ContactsNavigator).contacts

  async function importContact() {
    if (!contacts || pickingContact || busy) return
    setPickingContact(true)
    setError('')
    setContactPhones([])
    try {
      const [contact] = await contacts.select(['name', 'tel'], { multiple: false })
      if (!contact) return

      const phones = [...new Set((contact.tel ?? []).map(normalizePhone).filter(phone => mobilePhone.test(phone)))]
      const name = contact.name?.find(value => value.trim())?.trim().slice(0, 80)
      setDraft(current => ({ ...current, name: name || current.name, phone: phones.length === 1 ? phones[0] : '' }))
      if (phones.length > 1) setContactPhones(phones)
      if (!phones.length) setError('선택한 연락처에 국내 휴대폰 번호가 없습니다. 번호를 직접 입력해 주세요.')
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) {
        setError('연락처를 열지 못했습니다. 다시 시도하거나 직접 입력해 주세요.')
      }
    } finally {
      setPickingContact(false)
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!supabase || busy || pickingContact) return
    const phone = normalizePhone(draft.phone)
    if (!mobilePhone.test(phone) || !draft.name.trim()) { setError('기사명과 올바른 국내 휴대폰 번호를 입력해 주세요.'); return }
    setBusy(true); setError('')
    const value = { name: draft.name.trim(), company: draft.company.trim(), note: draft.note, phone, updated_at: new Date().toISOString() }
    try {
      const result = editing
        ? await supabase.from('external_drivers').update(value).eq('id', editing.id).eq('updated_at', editing.updated_at).eq('is_active', true).select('id').single()
        : await supabase.from('external_drivers').insert(value).select('id').single()
      if (result.error) throw new Error(result.error.code === '23505' ? '이미 등록된 휴대폰 번호입니다.' : '저장하지 못했습니다. 목록을 새로 불러온 후 다시 시도해 주세요.')
      setFormOpen(false); setEditing(null); setDraft(empty); setRevision(v => v + 1); setNotice('기사 정보를 저장했습니다.')
    } catch (e) { setError(e instanceof Error ? e.message : '저장하지 못했습니다.') }
    finally { setBusy(false) }
  }
  async function remove() {
    if (!supabase || !removing || busy) return
    setBusy(true); setError('')
    try {
      const result = await supabase.from('external_drivers').update({ is_active: false, updated_at: new Date().toISOString() }).eq('id', removing.id).eq('updated_at', removing.updated_at).select('id').single()
      if (result.error) throw result.error
      setRemoving(null); setRevision(v => v + 1); setNotice('기사 목록에서 삭제했습니다.')
    } catch { setError('삭제하지 못했습니다. 목록을 새로 불러온 후 다시 시도해 주세요.') }
    finally { setBusy(false) }
  }
  async function choose(driver: Driver) {
    if (!supabase || !reservationId || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const [reservation, currentDriver] = await Promise.all([
        supabase.from('reservations').select('id,hospital_id,scheduled_at,departure_address,destination_address,requested_note,trip_type,waiting_required,waiting_minutes').eq('id', reservationId).eq('status', 'external_dispatch').single(),
        supabase.from('external_drivers').select('id,name,company,phone,note,updated_at').eq('id', driver.id).eq('is_active', true).single(),
      ])
      if (reservation.error || currentDriver.error) throw new Error('예약 또는 기사 정보가 바뀌었습니다. 최신 목록에서 다시 선택해 주세요.')
      setPreview({ driver: currentDriver.data, body: dispatchMessage(reservation.data, hospitals[reservation.data.hospital_id] || '병원 확인 필요') })
    } catch (e) { setError(e instanceof Error ? e.message : '문자를 준비하지 못했습니다.') }
    finally { setBusy(false) }
  }
  async function copy() {
    if (!preview) return
    try { await navigator.clipboard.writeText(preview.body); setNotice('문자 내용을 복사했습니다. 문자 앱에서 붙여넣을 수 있습니다.') }
    catch { setError('자동 복사를 사용할 수 없습니다. 아래 내용을 길게 눌러 복사해 주세요.') }
  }
  const filtered = drivers.filter(d => `${d.name} ${d.company} ${d.phone}`.toLowerCase().includes(query.toLowerCase()))
  return <section ref={panel} tabIndex={-1} className="boss-sms-panel" aria-label={reservationId ? '외부 기사 문자 전송' : '외부 기사 관리'}>
    <header className="boss-toolbar"><h3>{reservationId ? '외부 기사 문자 전송' : '외부 기사 관리'}</h3><button type="button" disabled={busy || pickingContact} onClick={onClose}>닫기</button></header>
    {error && <p className="boss-error" role="alert">{error}</p>}{notice && <p className="boss-success" role="status">{notice}</p>}
    {preview ? <>
      <p><strong>{preview.driver.name}</strong> · {preview.driver.company}<br />받는 번호: {preview.driver.phone}</p>
      <label>보낼 문자 내용<textarea readOnly rows={12} value={preview.body} /></label>
      <p>내용과 받는 번호를 확인한 뒤 문자 앱에서 전송을 눌러 주세요.</p>
      <a className="boss-sms-link" href={`sms:${preview.driver.phone}?body=${encodeURIComponent(preview.body)}`}>문자 앱 열기</a>
      <button type="button" onClick={() => void copy()}>내용 복사</button>
      <button type="button" onClick={() => { setPreview(null); setNotice(''); setError('') }}>기사 다시 선택</button>
    </> : <>
      <div className="boss-sms-actions"><button type="button" disabled={busy || pickingContact} onClick={() => { setEditing(null); setDraft(empty); setContactPhones([]); setFormOpen(true); setError(''); setNotice('') }}>기사 등록</button><button type="button" disabled={busy || pickingContact} onClick={() => setRevision(v => v + 1)}>다시 불러오기</button></div>
      {formOpen && <form onSubmit={event => void save(event)} className="boss-driver-form">
        <h4>{editing ? '기사 편집' : '기사 등록'}</h4>
        {contacts
          ? <button type="button" disabled={busy || pickingContact} onClick={() => void importContact()}>전화부에서 선택</button>
          : <p>전화부에서 가져오려면 갤럭시의 Chrome에서 이 페이지를 열어 주세요.</p>}
        {contactPhones.length > 1 && <label>사용할 휴대폰 번호
          <select value={contactPhones.includes(draft.phone) ? draft.phone : ''} disabled={busy || pickingContact}
            onChange={event => setDraft(current => ({ ...current, phone: event.target.value }))}>
            <option value="">번호 선택</option>
            {contactPhones.map(phone => <option key={phone} value={phone}>{phone}</option>)}
          </select>
        </label>}
        <label>기사명<input required maxLength={80} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} disabled={busy || pickingContact} /></label>
        <label>회사명<input maxLength={120} value={draft.company} onChange={e => setDraft({ ...draft, company: e.target.value })} disabled={busy || pickingContact} /></label>
        <label>휴대폰 번호<input required type="tel" inputMode="tel" maxLength={20} placeholder="010-1234-5678" value={draft.phone} onChange={e => setDraft({ ...draft, phone: e.target.value })} disabled={busy || pickingContact} /></label>
        <label>메모<textarea maxLength={500} value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })} disabled={busy || pickingContact} /></label>
        <button type="submit" disabled={busy || pickingContact}>{busy ? '저장 중…' : '기사 저장'}</button><button type="button" disabled={busy || pickingContact} onClick={() => setFormOpen(false)}>취소</button>
      </form>}
      <label>기사 검색<input type="search" placeholder="기사명·회사명·전화번호" value={query} onChange={e => setQuery(e.target.value)} /></label>
      {loading ? <p role="status">기사 목록을 불러오는 중…</p> : <>
        {!filtered.length && <p>{drivers.length ? '검색 결과가 없습니다.' : '등록된 외부 기사가 없습니다. 기사 등록을 눌러 주세요.'}</p>}
        <ul className="boss-driver-list">{filtered.map(driver => <li key={driver.id}>
          <strong>{driver.name}</strong><p>{driver.company || '회사명 미등록'} · {driver.phone}</p>{driver.note && <p>{driver.note}</p>}
          <div className="boss-sms-actions">{reservationId && <button type="button" disabled={busy || pickingContact} onClick={() => void choose(driver)}>이 기사 선택</button>}
            <button type="button" disabled={busy || pickingContact} onClick={() => { setEditing(driver); setDraft(driver); setContactPhones([]); setFormOpen(true); setError(''); setNotice('') }}>편집</button>
            <button type="button" disabled={busy || pickingContact} onClick={() => setRemoving(driver)}>삭제</button></div>
          {removing?.id === driver.id && <div><p>{driver.name} 기사를 목록에서 삭제하시겠습니까?</p><button type="button" disabled={busy || pickingContact} onClick={() => void remove()}>삭제 확인</button><button type="button" disabled={busy || pickingContact} onClick={() => setRemoving(null)}>취소</button></div>}
        </li>)}</ul>
      </>}
    </>}
  </section>
}
