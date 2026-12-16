// 분류 서버(hometax-jev-worker) 호출 전용
importScripts('config.js');

// 이전 버전이 저장한 키·이용 코드·분류 기록은 더 이상 쓰지 않으므로 지운다
chrome.runtime.onInstalled.addListener(() => chrome.storage.local.clear());

async function classify(list) {
  if (!Array.isArray(list) || list.length > 8) throw new Error('잘못된 요청');
  // 이 세 필드만 전송한다 (카드번호·사업자번호·금액·날짜는 보내지 않음)
  const merchants = list.map((m) => ({ name: String(m.name), sector: String(m.sector), industry: String(m.industry) }));
  let res;
  try {
    res = await fetch(SERVER_URL + '/classify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchants }),
      signal: AbortSignal.timeout(60000),
    });
  } catch (_) {
    throw new Error('분류 서버에 연결하지 못했습니다');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '서버 오류 ' + res.status);
  if (!Array.isArray(data.results) || data.results.length !== list.length) throw new Error('서버 응답 형식이 예상과 다릅니다');
  return data.results;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || msg?.type !== 'classify') return;
  classify(msg.payload).then((data) => reply({ ok: true, data }), (e) => reply({ ok: false, error: e.message }));
  return true;
});
