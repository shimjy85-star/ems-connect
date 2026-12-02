import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'
import './BossDispatch.css'
import { BossTodayDispatch } from './BossTodayDispatch'
import { koreaDay } from './lib/tripDates'

type Row = { id: string; hospital_id: string; departure_address: string; destination_address: string; scheduled_at: string; created_at: string; updated_at: string; requested_note: string | null; status: string; trip_type: string | null; waiting_required: boolean | null; waiting_minutes: number | null }
type Choice = '9090' | 'external_dispatch' | 'cancelled'
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
const choiceLabel = { '9090': '9090 배차', external_dispatch: '타차량 배차', cancelled: '예약 취소' }
const patient = (r: Row) => r.requested_note?.match(/^환자명:\s*(.+)$/m)?.[1]?.trim() || '환자명 확인 필요'
const time = (value: string) => new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' })
const dispatchDate = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short' })
const timeOptions = Array.from({ length: 48 }, (_, index) => `${String(Math.floor(index / 2)).padStart(2, '0')}:${index % 2 ? '30' : '00'}`)
const koreaTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

export function BossDispatch({ onSignOut }: { onSignOut: () => void }) {
  const [rows, setRows] = useState<Row[]>([])
  const [hospitals, setHospitals] = useState<Record<string, string>>({})
  const [selected, setSelected] = useState<{ row: Row; choice: Choice } | null>(null)
  const [schedule, setSchedule] = useState<{ row: Row; day: string; slot: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [lastUpdate, setLastUpdate] = useState('')
  const [now, setNow] = useState(Date.now)
  const [installEvent, setInstallEvent] = useState<InstallEvent | null>(null)
  const [installNotice, setInstallNotice] = useState('')
  useEffect(() => {
    const handle = (e: Event) => { e.preventDefault(); setInstallEvent(e as InstallEvent) }
    window.addEventListener('beforeinstallprompt', handle)
    return () => window.removeEventListener('beforeinstallprompt', handle)
  }, [])
  useEffect(() => {
    const client = supabase
    if (!client) return
    let active = true, fetching = false
    const load = async () => {
      if (fetching || document.visibilityState === 'hidden') return
      fetching = true
      try {
        const hospitalResult = await client.from('hospitals').select('id,name')
        if (hospitalResult.error) throw hospitalResult.error
        const all: Row[] = []
        for (let offset = 0; ; offset += 1000) {
          const response = await client.from('reservations').select('id,hospital_id,departure_address,destination_address,scheduled_at,created_at,updated_at,requested_note,status,trip_type,waiting_required,waiting_minutes')
            .in('status', ['requested', 'approval_pending']).order('scheduled_at').order('id').range(offset, offset + 999)
          if (response.error) throw response.error
          if (!active) return
          all.push(...response.data)
          if (response.data.length < 1000) break
        }
        if (!active) return
        setRows(all); setHospitals(Object.fromEntries((hospitalResult.data ?? []).map(h => [h.id, h.name])))
        setError(''); setNow(Date.now()); setLastUpdate(new Date().toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul' }))
      } catch { if (active) setError('인터넷 연결을 확인해 주세요. 새로고침을 눌러 다시 확인할 수 있습니다.') }
      finally { fetching = false; if (active) setLoading(false) }
    }
    void load()
    const resume = () => void load()
    const channel = client.channel('boss-dispatch').on('postgres_changes', { event: '*', schema: 'public', table: 'reservations' }, resume).subscribe()
    const timer = window.setInterval(resume, 5000)
    document.addEventListener('visibilitychange', resume); window.addEventListener('online', resume)
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', resume); window.removeEventListener('online', resume); void client.removeChannel(channel) }
  }, [refresh])
  async function saveSchedule() {
    if (!schedule || busy || !supabase || !timeOptions.includes(schedule.slot)) return
    const scheduledAt = new Date(`${schedule.day}T${schedule.slot}:00+09:00`)
    if (!(scheduledAt.getTime() > Date.now())) {
      setError('현재 이후의 출발 예정 시간을 선택해 주세요.')
      return
    }
    setBusy(true); setError('')
    try {
      const { data, error } = await supabase.rpc('submit_reservation_change', {
        p_id: schedule.row.id,
        p_version: schedule.row.updated_at,
        p_kind: 'edit',
        p_data: { scheduled_at: scheduledAt.toISOString() },
        p_reason: '사장님 배차 전 출발 예정 시간 조정',
      })
      if (error) throw new Error(error.message)
      if (!data) throw new Error('저장 결과를 확인하지 못했습니다. 새로고침 후 확인해 주세요.')
      setSchedule(null)
      setRows([]); setLoading(true); setRefresh(v => v + 1)
      setResult(`출발 예정 시간을 ${time(scheduledAt.toISOString())}으로 저장했습니다.`)
    } catch (e) { setError(e instanceof Error ? e.message : '시간을 저장하지 못했습니다.') }
    finally { setBusy(false) }
  }
  async function confirm() {
    if (!selected || busy || !supabase) return
    setBusy(true); setError('')
    try {
      const latest = await supabase.from('reservations').select('updated_at,status').eq('id', selected.row.id).single()
      if (latest.error) throw latest.error
      if (latest.data.updated_at !== selected.row.updated_at || !['requested', 'approval_pending'].includes(latest.data.status)) throw new Error('예약 내용이 바뀌었습니다. 돌아가서 최신 예약을 확인해 주세요.')
      const response = selected.choice === '9090'
        ? await supabase.rpc('dispatch_9090', { p_reservation_id: selected.row.id, p_driver_id: '60874bf9-2dec-4e86-b733-6cc242787f4f' })
        : await supabase.rpc('resolve_pending_reservation', { p_reservation_id: selected.row.id, p_next: selected.choice })
      if (response.error) throw new Error(response.error.message)
      if (!response.data) throw new Error('처리 결과를 확인하지 못했습니다. 새로고침 후 확인해 주세요.')
      setResult(`${patient(selected.row)} · ${choiceLabel[selected.choice]} 처리했습니다.`)
      setRows(current => current.filter(r => r.id !== selected.row.id)); setSelected(null); setRefresh(v => v + 1)
    } catch (e) { setError(e instanceof Error ? e.message : '처리하지 못했습니다. 새로고침 후 확인해 주세요.') }
    finally { setBusy(false) }
  }
  async function install() {
    if (!installEvent) { setInstallNotice('갤럭시 크롬 오른쪽 위 ⋮ → 홈 화면에 추가 → 설치를 눌러 주세요. 아이폰은 Safari 공유 → 홈 화면에 추가를 사용하세요.'); return }
    try { await installEvent.prompt(); const answer = await installEvent.userChoice; setInstallNotice(answer.outcome === 'accepted' ? '설치를 요청했습니다. 홈 화면의 사장님 배차 아이콘으로 열어 주세요.' : '설치를 취소했습니다. 이 화면에서도 배차할 수 있습니다.'); setInstallEvent(null) }
    catch { setInstallNotice('브라우저 메뉴에서 홈 화면에 추가를 선택해 주세요.') }
  }
  const expired = (r: Row) => now >= new Date(r.created_at).getTime() + 86400000
  return <main className="boss-screen boss-dispatch-screen"><header className="boss-header"><div><small>EMS CONNECT</small><h1>사장님 배차</h1></div><button onClick={() => void install()}>휴대폰에 설치</button></header>
    {installNotice && <p className="boss-message" role="status">{installNotice}</p>}
    <div className="boss-workspace">
    <section className="boss-pending" aria-labelledby="boss-pending-title">
    <div className="boss-toolbar"><h2 id="boss-pending-title">배차할 예약 {rows.filter(r => !expired(r)).length}건</h2><button disabled={busy} onClick={() => setRefresh(v => v + 1)}>새로고침</button></div>
    <p className="boss-updated">{lastUpdate ? `마지막 확인 ${lastUpdate} · 자동으로 새 예약을 확인합니다.` : '예약을 확인하고 있습니다.'}</p>
    {result && <p className="boss-success" role="status">✓ {result}</p>}
    {error && <p className="boss-error" role="alert">{error}</p>}
    {schedule ? <section className="boss-card boss-confirm" aria-label="출발 예정 시간 조정">
      <h2>출발 예정 시간 조정</h2>
      <p>{hospitals[schedule.row.hospital_id]} · {patient(schedule.row)}</p>
      <p>현재 예약 시간: {time(schedule.row.scheduled_at)}</p>
      <form className="reservation-form" onSubmit={e => { e.preventDefault(); void saveSchedule() }}>
        <label>출발 날짜<input type="date" required min={koreaDay()} value={schedule.day} disabled={busy} onChange={e => setSchedule({ ...schedule, day: e.target.value })} /></label>
        <label>출발 시간 (한국시간)<select required value={schedule.slot} disabled={busy} onChange={e => setSchedule({ ...schedule, slot: e.target.value })}>
          <option value="">30분 단위 시간 선택</option>
          {timeOptions.map(slot => <option key={slot} value={slot}>{slot}</option>)}
        </select></label>
        <button type="submit" className="boss-primary" disabled={busy}>{busy ? '저장 중…' : '변경 시간 저장'}</button>
        <button type="button" disabled={busy} onClick={() => { setSchedule(null); setError('') }}>돌아가기</button>
      </form>
    </section> : selected ? <section className="boss-card boss-confirm" aria-label="배차 최종 확인"><h2>{choiceLabel[selected.choice]} 하시겠습니까?</h2><p>{hospitals[selected.row.hospital_id]} · {patient(selected.row)}</p><strong>{time(selected.row.scheduled_at)}</strong><p>출발: {selected.row.departure_address}</p><p>도착: {selected.row.destination_address}</p><p>{selected.choice === '9090' ? '71나9090 · 심재용 기사에게 배차합니다.' : selected.choice === 'external_dispatch' ? '타차량배차 목록으로 옮깁니다. 다른 기사에게는 직접 연락해 주세요.' : '예약이 취소됩니다. 내용을 다시 확인해 주세요.'}</p><button className={selected.choice === 'cancelled' ? 'boss-danger' : 'boss-primary'} disabled={busy || !!error && !rows.length} onClick={() => void confirm()}>{busy ? '처리 중입니다…' : `예, ${choiceLabel[selected.choice]} 확정`}</button><button disabled={busy} onClick={() => { setSelected(null); setError('') }}>아니요, 돌아가기</button></section>
      : loading ? <p className="boss-message">예약을 불러오는 중입니다…</p> : !rows.length && !error ? <section className="boss-card"><h2>배차할 예약이 없습니다.</h2><p>새 예약이 들어오면 여기에 표시됩니다.</p></section> : rows.map(r => <article className="boss-card" key={r.id}><p className="boss-time"><time dateTime={r.scheduled_at}>{koreaTime.format(new Date(r.scheduled_at))}</time><small>{dispatchDate.format(new Date(r.scheduled_at))}</small></p><p className="boss-hospital">{hospitals[r.hospital_id] || '병원 확인 필요'}</p><h2>{patient(r)}</h2><dl><dt>출발</dt><dd>{r.departure_address}</dd><dt>도착</dt><dd>{r.destination_address}</dd></dl><p>{r.trip_type === 'round_trip' ? '왕복' : r.trip_type === 'one_way' ? '편도' : '운행 유형 확인 필요'} · {r.waiting_required ? `현장 대기 ${r.waiting_minutes ?? 0}분` : r.waiting_required === false ? '현장 대기 없음' : '대기 여부 확인 필요'}</p><details><summary>연락처·환자 요청 확인</summary><p className="boss-notes">{r.requested_note || '추가 요청 없음'}</p></details>
        {expired(r) ? <p>24시간 경과 · 자동 취소 확인 중</p> : <>
          <button type="button" disabled={!!error} onClick={() => {
            const slot = koreaTime.format(new Date(r.scheduled_at))
            setSchedule({ row: r, day: koreaDay(r.scheduled_at), slot: timeOptions.includes(slot) ? slot : '' })
            setResult('')
          }}>출발 시간 조정</button>
          <div className="boss-choices"><button className="boss-primary" disabled={!!error} onClick={() => { setSelected({ row: r, choice: '9090' }); setResult('') }}>9090 배차</button><button className="boss-external" disabled={!!error} onClick={() => { setSelected({ row: r, choice: 'external_dispatch' }); setResult('') }}>타차량 배차</button><button className="boss-cancel" disabled={!!error} onClick={() => { setSelected({ row: r, choice: 'cancelled' }); setResult('') }}>예약 취소</button></div>
        </>}</article>)}
    </section>
    <BossTodayDispatch hospitals={hospitals} refreshToken={refresh} />
    </div>
    <footer className="boss-footer"><a href="/">관리자 전체 화면</a><button disabled={busy} onClick={onSignOut}>로그아웃</button></footer>
  </main>
}
