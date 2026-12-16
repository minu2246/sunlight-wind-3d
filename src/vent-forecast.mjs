const fields = ['wind_direction_10m', 'wind_speed_10m', 'wind_gusts_10m', 'precipitation_probability', 'temperature_2m'];

export async function ventilationForecast(lat, lon, fetcher = fetch) {
  if (lat == null || lon == null || lat === '' || lon === '' || !Number.isFinite(+lat) ||
      !Number.isFinite(+lon) || Math.abs(+lat) > 90 || Math.abs(+lon) > 180) throw new Error('좌표를 확인하세요.');
  const query = new URLSearchParams({ latitude: lat, longitude: lon, timezone: 'Asia/Seoul', forecast_days: '2' });
  async function read(endpoint, hourly, extra = '') {
    const res = await fetcher(endpoint + '?' + query + '&hourly=' + hourly.join(',') + extra, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error('예보 제공처에서 응답을 받지 못했습니다.');
    return (await res.json()).hourly;
  }
  const [weather, air] = await Promise.allSettled([
    read('https://api.open-meteo.com/v1/forecast', fields, '&wind_speed_unit=ms'),
    read('https://air-quality-api.open-meteo.com/v1/air-quality', ['pm2_5', 'pm10'])
  ]);
  if (weather.status !== 'fulfilled' || !Array.isArray(weather.value?.time)) throw new Error('시간별 기상 예보를 불러오지 못했습니다.');
  const aq = air.status === 'fulfilled' ? air.value : null;
  const airIndex = new Map((aq?.time ?? []).map((time, i) => [time, i]));
  return { fetchedAt: new Date().toISOString(), hours: weather.value.time.map((time, i) => ({
    time, ...Object.fromEntries(fields.map(key => [key, weather.value[key]?.[i] ?? null])),
    pm25: aq?.pm2_5?.[airIndex.get(time)] ?? null, pm10: aq?.pm10?.[airIndex.get(time)] ?? null
  })) };
}

// connected(들이는 창, 내보내는 창): 두 창이 열린 문으로 이어진 방에 있는지. 없으면 모두 이어진 것으로 본다.
export function recommendVentilation(hours, windows, { now, goal, rain = 25, gust = 12, pm25 = 35, pm10 = 80, connected }) {
  const angle = (a, b) => Math.cos((a - b) * Math.PI / 180);
  const candidates = [];
  let missing = 0;
  for (const hour of hours) {
    if (hour.time < now) continue;
    const { wind_direction_10m: dir, wind_speed_10m: wind, wind_gusts_10m: gusts, precipitation_probability: precip, temperature_2m: temp } = hour;
    if (![dir, wind, gusts, precip, temp, hour.pm25, hour.pm10].every(Number.isFinite)) { missing++; continue; }
    if (wind < .5 || gusts > gust || precip > rain || hour.pm25 > pm25 || hour.pm10 > pm10) continue;
    const facing = windows.map(w => ({ ...w, factor: angle(dir, w.bearing) }));
    const inlet = facing.filter(w => w.factor > .17).sort((a,b) => b.factor * b.width - a.factor * a.width)[0];
    if (!inlet) continue;
    const outlet = facing.filter(w => w !== inlet && w.factor < -.17 && (!w.zone || !inlet.zone || w.zone === inlet.zone) && (!connected || connected(inlet, w))).sort((a,b) => a.factor - b.factor)[0];
    const residual = Math.min(wind, 5) * inlet.factor + (outlet ? 3 : 0);
    const score = goal === 'air' ? -hour.pm25 + residual * .1 : goal === 'cool' ? -temp + residual * .2 : residual;
    candidates.push({ hour, inlet, outlet, score });
  }
  return { missing, best: candidates.sort((a,b) => b.score - a.score || a.hour.time.localeCompare(b.hour.time)).slice(0, 3) };
}
