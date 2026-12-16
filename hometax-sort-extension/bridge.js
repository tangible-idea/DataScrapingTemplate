// content.js(MAIN world)와 background.js 사이를 이어 준다. 키나 저장소는 다루지 않는다.
window.addEventListener('message', (e) => {
  if (e.source !== window || e.data?.__htxJev !== 'req') return;
  const { id, type, payload } = e.data;
  const reply = (r) => window.postMessage({ __htxJev: 'res', id, ...r }, location.origin);
  try {
    chrome.runtime.sendMessage({ type, payload }).then(
      (r) => reply(r || { ok: false, error: '확장 응답 없음' }),
      (err) => reply({ ok: false, error: err.message })
    );
  } catch (_) {
    reply({ ok: false, error: '확장이 업데이트되었습니다. 홈택스 페이지를 새로고침하세요' });
  }
});
