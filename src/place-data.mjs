const base = 'https://www.altimetercloud.com/api';
const cache = new Map();
const LIMIT = 5_000_000;

async function provider(path, key, { fetcher = fetch, ttl = 86_400_000 } = {}) {
  const entry = cache.get(key);
  if (entry && Date.now() < entry.expires) return entry.value;
  const response = await fetcher(`${base}${path}`, {
    headers: { 'User-Agent': 'sunlight-wind-3d/0.1 (https://github.com/minu2246/sunlight-wind-3d)', Accept: 'application/json' },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(response.status === 429 ? '데이터 제공처의 요청 한도에 도달했습니다. 잠시 뒤 다시 시도하세요.' : `데이터 제공처 응답 오류 (${response.status})`);
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > LIMIT) throw new Error('주변 건물 데이터가 너무 큽니다.');
  const body = await response.text();
  if (body.length > LIMIT) throw new Error('주변 건물 데이터가 너무 큽니다.');
  const value = JSON.parse(body);
  if (!value.success) throw new Error('장소 데이터를 가져올 수 없습니다.');
  cache.set(key, { value, expires: Date.now() + ttl });
  return value;
}

export async function searchPlaces(query, options = {}) {
  const q = String(query || '').trim();
  if (q.length < 2 || q.length > 120) throw new Error('장소나 주소를 2~120자로 입력하세요.');
  const coordinates = q.match(/^([+-]?\d{1,2}(?:\.\d+)?)\s*[,，]\s*([+-]?\d{1,3}(?:\.\d+)?)$/);
  if (coordinates) {
    const lat = Number(coordinates[1]), lon = Number(coordinates[2]);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('위도·경도 범위를 확인하세요.');
    return { source: 'coordinates', places: [{ name: `좌표 ${lat}, ${lon}`, detail: '직접 입력', lat, lon, type: 'coordinates' }] };
  }
  const vworldKey = options.vworldKey ?? process.env.VWORLD_API_KEY;
  const looksLikeParcel = /[가-힣]+(?:동|읍|면|리)\s*\d+(?:-\d+)?/.test(q);
  if (looksLikeParcel && !vworldKey) throw new Error('지번 주소 검색에는 브이월드 API 키가 필요합니다. 서버에 VWORLD_API_KEY를 설정하세요.');
  if (vworldKey) {
    const fetcher = options.fetcher ?? fetch;
    const url = new URL('https://api.vworld.kr/req/search');
    for (const [key, value] of Object.entries({
      service: 'search', request: 'search', version: '2.0', type: 'ADDRESS',
      category: 'PARCEL', format: 'json', crs: 'EPSG:4326', size: '5', query: q, key: vworldKey
    })) url.searchParams.set(key, value);
    const response = await fetcher(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`브이월드 주소 검색 오류 (${response.status})`);
    const data = await response.json();
    if (data.response?.status === 'OK') {
      const items = data.response.result?.items || [];
      const places = items.map(item => ({
        name: item.address?.parcel || item.title || q, detail: '지번 주소',
        lat: Number(item.point?.y), lon: Number(item.point?.x), type: 'address'
      })).filter(place => Number.isFinite(place.lat) && Number.isFinite(place.lon));
      if (places.length) return { source: 'vworld-address', places };
    }
    if (looksLikeParcel) throw new Error('일치하는 지번 주소가 없습니다. 시·구를 포함한 주소로 다시 검색하세요.');
  }
  const data = await provider(`/places/?q=${encodeURIComponent(q)}&limit=5`, `places:${q.toLowerCase()}`, options);
  return { source: data.source, places: (data.places || []).filter(p => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon))).map(p => ({
    name: p.name, detail: [p.state, p.country].filter(Boolean).join(', '), lat: Number(p.lat), lon: Number(p.lon), type: p.type
  })) };
}

export async function nearbyBuildings(lat, lon, options) {
  if (lat === null || lon === null || lat === '' || lon === '') throw new Error('유효한 위치 좌표가 필요합니다.');
  const latitude = Number(lat), longitude = Number(lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new Error('유효한 위치 좌표가 필요합니다.');
  const data = await provider(`/buildings/?lat=${latitude}&lon=${longitude}&size_km=0.5`, `buildings:${latitude.toFixed(5)}:${longitude.toFixed(5)}`, options);
  if (!['ok', 'partial'].includes(data.status) || data.buildings?.type !== 'FeatureCollection') throw new Error('이 위치의 건물 데이터가 제공되지 않습니다.');
  return { geojson: data.buildings, status: data.status, truncated: Boolean(data.truncated), count: data.count, release: data.release };
}
