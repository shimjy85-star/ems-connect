import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'

export function DriverGps({id}: {id:string}) {
  const [on,setOn] = useState(() => sessionStorage.getItem('gpsTrip') === id)
  const [msg,setMsg] = useState('GPS 신호 대기 중')
  useEffect(() => {
    const client = supabase
    if (!on || !client) return
    if (!navigator.geolocation) return
    let active=true, busy=false, sent=0
    let latest: GeolocationPosition | undefined
    async function send() {
      if (!client || !active || busy || !latest || latest.timestamp <= sent) return
      const p=latest
      busy=true
      try {
        const {error}=await client.from('trip_live_locations').upsert({reservation_id:id, latitude:p.coords.latitude, longitude:p.coords.longitude, measured_at:new Date(p.timestamp).toISOString()})
        if(error) throw error
        sent=p.timestamp
        if(active) setMsg('위치 공유 중 · 운행 화면을 열어 두세요.')
      } catch {if(active) setMsg('위치 전송 실패 · 재시도 중')}
      finally {busy=false}
    }
    const watch=navigator.geolocation.watchPosition(p=>{latest=p;if(!sent) void send()},e=>{if(active)setMsg(e.code===1?'브라우저 위치 권한을 허용하고 공유를 다시 시작하세요.':'GPS 신호 대기 중')},{enableHighAccuracy:true,maximumAge:0,timeout:20000})
    const timer=window.setInterval(()=>void send(),5000)
    return ()=>{active=false;window.clearInterval(timer);navigator.geolocation.clearWatch(watch)}
  },[id,on])
  return <div><p role="status">{on?(navigator.geolocation ? msg : 'GPS를 사용할 수 없습니다.'):'위치 공유가 중지되었습니다.'}</p><button type="button" onClick={()=>{
    if(on) sessionStorage.removeItem('gpsTrip')
    else sessionStorage.setItem('gpsTrip',id)
    if (!on) setMsg('GPS 신호 대기 중')
    setOn(!on)
  }}>{on?'위치 공유 중지':'위치 공유 시작'}</button></div>
}

type Point={latitude:number;longitude:number;measured_at:string}
export function HospitalGps({id}:{id:string}) {
  const [open,setOpen]=useState(false)
  const [checkedAt,setCheckedAt]=useState(0)
  const [point,setPoint]=useState<Point|null>(null)
  const [error,setError]=useState(false)
  useEffect(()=>{
    if(!open)return
    let active=true,busy=false
    async function read(){
      if(!supabase||busy)return
      busy=true
      try{
        const r=await supabase.from('trip_live_locations').select('latitude,longitude,measured_at').eq('reservation_id',id).maybeSingle()
        if(r.error)throw r.error
        if(active){setCheckedAt(Date.now());setPoint(r.data);setError(false)}
      }catch{if(active){setError(true);setPoint(null)}}
      finally{busy=false}
    }
    void read()
    const timer=window.setInterval(()=>void read(),5000)
    return ()=>{active=false;window.clearInterval(timer)}
  },[id,open])
  const lat=point?.latitude??0,lon=point?.longitude??0
  const params=new URLSearchParams({bbox:[lon-.012,lat-.008,lon+.012,lat+.008].join(','),layer:'mapnik',marker:[lat,lon].join(',')})
  return <div><button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'지도 닫기':'실시간 차량 위치'}</button>
    {open&&(point?<><p>{checkedAt-Date.parse(point.measured_at)>90000?'위치 갱신 지연 · 마지막 위치':'최근 차량 위치'} · {new Date(point.measured_at).toLocaleTimeString('ko-KR')}</p>
    <iframe title="이송 차량 위치" referrerPolicy="no-referrer" width="100%" height="300" src={'https://www.openstreetmap.org/export/embed.html?'+params}/></>:<p>{error?'위치 조회 실패 · 재시도 중':'기사의 위치 신호를 기다리고 있습니다.'}</p>)}</div>
}
