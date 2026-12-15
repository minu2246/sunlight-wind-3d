// NOAA-style solar position. Date is an absolute instant; longitude east positive.
// Returns altitude above horizon and clockwise azimuth from north in degrees.
export function solarPosition(date, latitude, longitude) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const t = (jd - 2451545) / 36525;
  const r = Math.PI / 180;
  const norm = value => ((value % 360) + 360) % 360;
  const meanLongitude = norm(280.46646 + t * (36000.76983 + t * 0.0003032));
  const anomaly = norm(357.52911 + t * (35999.05029 - 0.0001537 * t));
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const equationCenter = Math.sin(anomaly * r) * (1.914602 - t * (0.004817 + 0.000014 * t))
    + Math.sin(2 * anomaly * r) * (0.019993 - 0.000101 * t) + Math.sin(3 * anomaly * r) * 0.000289;
  const trueLongitude = meanLongitude + equationCenter;
  const omega = 125.04 - 1934.136 * t;
  const apparentLongitude = trueLongitude - 0.00569 - 0.00478 * Math.sin(omega * r);
  const meanObliquity = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const obliquity = meanObliquity + 0.00256 * Math.cos(omega * r);
  const declination = Math.asin(Math.sin(obliquity * r) * Math.sin(apparentLongitude * r));
  const y = Math.tan(obliquity * r / 2) ** 2;
  const equationTime = 4 / r * (y * Math.sin(2 * meanLongitude * r)
    - 2 * eccentricity * Math.sin(anomaly * r)
    + 4 * eccentricity * y * Math.sin(anomaly * r) * Math.cos(2 * meanLongitude * r)
    - 0.5 * y * y * Math.sin(4 * meanLongitude * r)
    - 1.25 * eccentricity * eccentricity * Math.sin(2 * anomaly * r));
  const utcMinutes = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  const trueSolarMinutes = ((utcMinutes + equationTime + 4 * longitude) % 1440 + 1440) % 1440;
  const hourAngle = (trueSolarMinutes / 4 - 180) * r;
  const latitudeRadians = latitude * r;
  const east = -Math.cos(declination) * Math.sin(hourAngle);
  const north = Math.cos(latitudeRadians) * Math.sin(declination)
    - Math.sin(latitudeRadians) * Math.cos(declination) * Math.cos(hourAngle);
  const up = Math.sin(latitudeRadians) * Math.sin(declination)
    + Math.cos(latitudeRadians) * Math.cos(declination) * Math.cos(hourAngle);
  return { altitude: Math.asin(Math.max(-1, Math.min(1, up))) / r, azimuth: norm(Math.atan2(east, north) / r) };
}

export function dailyIntervals({ date, latitude, longitude, evaluate, stepMinutes = 5 }) {
  const intervals = [];
  const samples = [];
  const start = new Date(`${date}T00:00:00+09:00`).getTime();
  let activeStart = null;
  for (let minute = 0; minute <= 1440; minute += stepMinutes) {
    const sun = solarPosition(new Date(start + minute * 60000), latitude, longitude);
    const verdict = minute < 1440 ? evaluate(sun) : { possible: false };
    const active = verdict.possible === true;
    samples.push({ minute, active, unknown: verdict.possible === null, sun });
    if (active && activeStart === null) activeStart = minute;
    if (!active && activeStart !== null) {
      intervals.push({ start: activeStart, end: minute });
      activeStart = null;
    }
  }
  return { intervals, samples, stepMinutes };
}

// 일조권 판례 기준(동지일, 진태양시가 아닌 한국 표준시로 단순화): 09~15시 중 연속 2시간 이상 또는 08~16시 중 합계 4시간 이상 직사광이면 충족.
// day = dailyIntervals 결과. 높이 미상 건물로 판정 불가한 시각이 있으면 unknown.
export function solsticeVerdict(day) {
  const step = day.stepMinutes; let run = 0, continuous = 0, total = 0, unknown = false;
  for (const s of day.samples) {
    if (s.minute >= 540 && s.minute < 900) { run = s.active ? run + step : 0; continuous = Math.max(continuous, run); }
    if (s.minute >= 480 && s.minute < 960) { if (s.active) total += step; if (s.unknown) unknown = true; }
  }
  return { continuous, total, ok: continuous >= 120 || total >= 240, unknown };
}
