import test from 'node:test';
import assert from 'node:assert/strict';
import { publicAssetAllowed } from '../src/public-path.mjs';

test('3D 모듈과 의존 모듈을 브라우저에 제공한다', () => {
  for (const path of ['/index.html', '/style.css', '/src/app.mjs', '/src/neighborhood3d.mjs', '/src/geometry.mjs']) {
    assert.equal(publicAssetAllowed(path), true, `${path} should load`);
  }
});

test('비공개 작업 문서와 프로젝트 저장 영역은 제공하지 않는다', () => {
  for (const path of ['/HANDOFF.md', '/CLAUDE.md', '/local/tmp/import-one.json', '/src/../HANDOFF.md']) {
    assert.equal(publicAssetAllowed(path), false, `${path} should be hidden`);
  }
});
