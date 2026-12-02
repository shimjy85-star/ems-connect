import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'
import { koreaDay } from './lib/tripDates'

type Total = { id: string; name: string; count: number }

export function MonthlyHospitalTrips({ refresh, connected }: { refresh: number; connected: boolean }) {
  const [month, setMonth] = useState(() => koreaDay().slice(0, 7))
  const [result, setResult] = useState<{ month: string; totals: Total[]; error: boolean } | null>(null)
  useEffect(() => {
    const client = supabase
    if (!client || !connected) return
    const controller = new AbortController()
    async function load() {
      const [year, number] = month.split('-').map(Number)
      const start = new Date(Date.UTC(year, number - 1, 1, -9)).toISOString()
      const end = new Date(Date.UTC(year, number, 1, -9)).toISOString()
      const counts = new Map<string, Total>()
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await client!.from('reservations')
          .select('hospital_id,hospitals(name)').eq('status', 'completed')
          .gte('scheduled_at', start).lt('scheduled_at', end).order('id')
          .range(offset, offset + 499).abortSignal(controller.signal)
          .returns<{ hospital_id: string; hospitals: { name: string } | null }[]>()
        if (controller.signal.aborted) return
        if (error) throw error
        for (const row of data ?? []) {
          const total = counts.get(row.hospital_id) ?? { id: row.hospital_id, name: row.hospitals?.name ?? '소속 미확인', count: 0 }
          total.count++
          counts.set(row.hospital_id, total)
        }
        if ((data?.length ?? 0) < 500) break
      }
      setResult({ month, totals: [...counts.values()].sort((a,b) => b.count - a.count || a.name.localeCompare(b.name, 'ko')), error: false })
    }
    void load().catch(() => { if (!controller.signal.aborted) setResult({ month, totals: [], error: true }) })
    return () => controller.abort()
  }, [month, refresh, connected])
  const rows = result?.totals ?? []
  return <section className="panel monthly-trips" aria-labelledby="monthly-title">
    <header><div><h2 id="monthly-title">월별 병원 운행 횟수</h2><p>한국시간 출발 예정일 기준 · 이송 완료 건수</p></div>
      <label>조회 월 <input type="month" value={month} onChange={e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) setMonth(e.target.value) }} /></label>
    </header>
    {!connected ? <p>로그인 후 운행 기록을 확인할 수 있습니다.</p>
      : result?.month !== month ? <p role="status">집계 중…</p>
      : result.error ? <p role="alert">운행 기록을 불러오지 못했습니다.</p>
      : !rows.length ? <p>이 달에 완료된 운행이 없습니다.</p>
      : <ul>{rows.map(row => <li key={row.id}><span>{row.name}</span><span className="trip-bar-track" aria-hidden="true"><i style={{ width: (row.count / rows[0].count * 100) + '%' }} /></span><strong>{row.count}회</strong></li>)}</ul>}
  </section>
}
