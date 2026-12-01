const halfHour = 30 * 60_000
export const slots = Array.from({length:48}, (_,i) => String(Math.floor(i/2)).padStart(2,'0') + (i%2 ? ':30' : ':00'))
export const koreaTime = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0,16)
export const defaultDeparture = () => koreaTime(Math.ceil((Date.now() + 3600_000) / halfHour) * halfHour)
export function departureIso(value: string) {
  const stamp = Date.parse(value + ':00+09:00')
  return slots.includes(value.slice(11)) && Number.isFinite(stamp) ? new Date(stamp).toISOString() : ''
}
