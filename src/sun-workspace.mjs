import { sunReaches } from './geometry.mjs';

export function floorExposure(width, depth, samples, boxes, size = .25) {
  const cols = Math.ceil(width / size), rows = Math.ceil(depth / size);
  const minutes = new Uint16Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const point = { x: (col + .5) * width / cols - width / 2, y: depth / 2 - (row + .5) * depth / rows, z: 0 };
      for (const sample of samples) {
        if (sunReaches(point, sample.toSun, sample.openings, boxes)) minutes[row * cols + col] += 10;
      }
    }
  }
  return { cols, rows, minutes };
}

export function setupSunWorkspace({ date, minute, comparison, exposure }) {
  const get = id => document.getElementById(id);
  const change = (field, value) => {
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  get('seasonDates').addEventListener('click', event => {
    const day = event.target.dataset.date;
    if (day) change(date, date.value.slice(0, 4) + '-' + day);
  });
  get('compareSun').addEventListener('click', () => {
    const first = get('compareA').value, second = get('compareB').value;
    const out = get('seasonResults');
    if (!first || !second) { out.textContent = '비교할 날짜 두 개를 선택하세요.'; return; }
    const rows = comparison([first, second, ...Array.from({ length: 12 }, (_, i) =>
      first.slice(0, 4) + '-' + String(i + 1).padStart(2, '0') + '-15')]);
    const list = document.createElement('ul');
    const max = Math.max(1, ...rows.map(row => row.total));
    rows.forEach((row, index) => {
      const item = document.createElement('li'), label = document.createElement('span'), bar = document.createElement('meter');
      label.textContent = (index < 2 ? '비교 ' + (index + 1) + ' · ' : '') + row.date + ' · ' + row.total + '분'
        + (row.unknownMinutes ? ' · 미확인 ' + row.unknownMinutes + '분' : '');
      bar.max = max; bar.value = row.total; bar.setAttribute('aria-label', label.textContent);
      item.append(label, bar); list.append(item);
    });
    out.replaceChildren(list);
  });
  get('exposureMode').addEventListener('change', event => {
    const canvas = get('exposureCanvas');
    canvas.hidden = event.target.value !== 'daily';
    get('exposureLegend').hidden = canvas.hidden;
    get('exposureHint').textContent = canvas.hidden ? '위 평면도에 선택 시각의 직사광이 표시됩니다.' : '짙은 파랑 0분 · 주황은 이 방에서 가장 오래 받은 구역. 셀을 눌러 시간을 확인하세요.';
    if (canvas.hidden) return;
    const { cols, rows, minutes } = exposure();
    const width = 480, height = Math.round(width * rows / cols);
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d'), max = Math.max(1, ...minutes);
    get('exposureMax').textContent = Math.max(...minutes) + '분';
    get('exposureHint').textContent += ' 최대 ' + Math.max(...minutes) + '분 · 위쪽은 방 모델의 북쪽 벽.';
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const v = minutes[y * cols + x] / max;
        ctx.fillStyle = 'hsl(' + (220 - 190 * v) + ' 65% ' + (34 + 23 * v) + '%)';
        ctx.fillRect(x * width / cols, y * height / rows, Math.ceil(width / cols), Math.ceil(height / rows));
      }
    }
    canvas.onclick = event => {
      const rect = canvas.getBoundingClientRect();
      const x = Math.min(cols - 1, Math.floor((event.clientX - rect.left) * cols / rect.width));
      const y = Math.min(rows - 1, Math.floor((event.clientY - rect.top) * rows / rect.height));
      get('exposureCell').textContent = '선택 구역 직사광 약 ' + minutes[y * cols + x] + '분';
    };
  });

  let timer;
  const playback = get('playSun');
  const stop = () => { clearInterval(timer); timer = undefined; playback.textContent = '일조 재생'; };
  date.addEventListener('input', stop);
  playback.onclick = () => {
    if (timer !== undefined) { stop(); return; }
    const times = get('sunTimes').textContent.match(/\d{2}:\d{2}/g);
    if (times?.length !== 2) return;
    const [start, end] = times.map(time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3)));
    const step = Number(minute.step);
    const last = Math.min(Number(minute.max), Math.ceil(end / step) * step);
    change(minute, Math.floor(start / step) * step);
    playback.textContent = '일시정지';
    timer = setInterval(() => {
      change(minute, Math.min(last, Number(minute.value) + step * Number(get('playRate').value)));
      if (Number(minute.value) >= last) stop();
    }, 500);
  };
}
