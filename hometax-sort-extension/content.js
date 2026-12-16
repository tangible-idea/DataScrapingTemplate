/*
 * 홈택스 그리드 정렬 도우미 (MAIN world content script)
 *
 * 실제 홈택스(WebSquare5) 화면에서 확인한 사항:
 *  - 그리드: .w2grid[id]  (예: mf_txppWframe_grdCshpt), WebSquare.util.getComponentById 로 접근
 *  - grid.getDataList() → dataList id 문자열 (예: mf_txppWframe_dlt_grdCshpt)
 *  - dataList.setFilter({type:'sort', sortIndex, sortOrder:'1'|'-1', dataType:'number'|'text'})
 *    → 데이터/행 상태를 바꾸지 않고 보이는 순서만 정렬. clearSortFilter() 로 원복.
 *  - 헤더 th 는 숨김 컬럼 포함해서 컬럼과 1:1 순서
 *  - 서버 페이징: pageList 컴포넌트(getSelectedIndex/getCount), a[data-index=N] 클릭으로 이동
 */
(() => {
  if (window.__htxSortLoaded) return;
  window.__htxSortLoaded = true;

  const TAG = '[홈택스정렬]';
  const log = (...a) => console.log(TAG, ...a);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- WebSquare 접근 ----------
  function getComp(id) {
    const tries = [
      () => window.WebSquare?.util?.getComponentById?.(id),
      () => window.$p?.getComponentById?.(id),
    ];
    for (const t of tries) {
      try {
        const c = t();
        if (c && typeof c === 'object' && !(c instanceof Element)) return c;
      } catch (_) {}
    }
    return null;
  }

  const isDL = (o) => o && typeof o === 'object' && typeof o.getRowCount === 'function' && typeof o.getRowJSON === 'function';

  function dlByName(name, gridId) {
    name = String(name).replace(/^data:/, '').trim();
    const ids = [name];
    const parts = gridId.split('_');
    for (let i = parts.length - 1; i > 0; i--) ids.push(parts.slice(0, i).join('_') + '_' + name);
    for (const id of ids) {
      const d = getComp(id);
      if (isDL(d)) return d;
    }
    return null;
  }

  function resolveDataList(comp, gridId) {
    const cands = [];
    try { cands.push(comp.getDataList?.()); } catch (_) {}
    cands.push(comp.options?.dataList);
    for (const x of cands) {
      if (isDL(x)) return x;
      if (typeof x === 'string' && x) {
        const d = dlByName(x, gridId);
        if (d) return d;
      }
    }
    return null;
  }

  // 헤더 칸 텍스트 (확장이 넣은 버튼 글자는 제외)
  function thLabel(th) {
    const c = th.cloneNode(true);
    c.querySelectorAll('.htx-sort-btn, .htx-alldeduct-btn, .htx-allpages-btn').forEach((e) => e.remove());
    return c.textContent.replace(/[⇅▲▼]/g, '').replace(/\s+/g, ' ').trim();
  }

  function getColumns(el, comp) {
    const cols = [];
    const n = comp.getColumnCount?.() || 0;
    for (let i = 0; i < n; i++) {
      const id = comp.getColumnID(i);
      let visible = true;
      try { if (comp.getColumnVisible(id) === false) visible = false; } catch (_) {}
      cols.push({ id, visible, label: '' });
    }
    // 홈택스가 정렬 시 헤더 칸 안에 정렬표시용 td를 끼워 넣으므로, 그리드 id로 시작하는 최상위 헤더 칸만 사용
    let allTh = [...el.querySelectorAll('thead th[id], thead td[id]')].filter(
      (t) => t.id.startsWith(el.id + '_') && !t.parentElement.closest('th, td')
    );
    if (!allTh.length) allTh = [...el.querySelectorAll('thead th, thead td')].filter((t) => !t.parentElement.closest('th, td'));
    if (allTh.length === cols.length) {
      cols.forEach((c, i) => { c.label = thLabel(allTh[i]); c.th = allTh[i]; });
    } else {
      const visTh = allTh.filter((t) => t.offsetWidth > 0);
      const vis = cols.filter((c) => c.visible);
      if (visTh.length === vis.length) vis.forEach((c, i) => { c.label = thLabel(visTh[i]); c.th = visTh[i]; });
    }
    // 체크박스 컬럼 제외
    return cols.filter((c) => c.id !== 'chk' && !/전체선택/.test(c.label));
  }

  function findPageList(gridEl) {
    const prefix = gridEl.id.slice(0, gridEl.id.lastIndexOf('_') + 1);
    const links = [...document.querySelectorAll('a.w2page_link[data-index]')];
    const roots = new Set();
    links.forEach((a) => {
      // 링크의 id: <pageListId>_page_N
      const m = a.id && a.id.match(/^(.*)_page_\d+$/);
      if (m) roots.add(m[1]);
    });
    const comps = [...roots]
      .map((id) => ({ el: document.getElementById(id), comp: getComp(id) }))
      .filter((x) => x.el && x.el.offsetParent !== null && x.comp && typeof x.comp.getSelectedIndex === 'function' && typeof x.comp.getCount === 'function');
    return comps.find((x) => x.el.id.startsWith(prefix)) || comps[0] || null;
  }

  function findGrids() {
    return [...document.querySelectorAll('.w2grid[id]')]
      .filter((el) => el.offsetParent !== null && !el.parentElement.closest('.w2grid'))
      .map((el) => {
        const comp = getComp(el.id);
        if (!comp) return null;
        const dl = resolveDataList(comp, el.id);
        if (!dl) return null;
        return { el, id: el.id, comp, dl, cols: getColumns(el, comp) };
      })
      .filter(Boolean);
  }

  // ---------- 값 비교 ----------
  function num(v) {
    if (typeof v === 'number') return v;
    if (v == null) return null;
    const s = String(v).replace(/[,\s원₩]/g, '');
    return s !== '' && /^-?\d+(\.\d+)?$/.test(s) ? parseFloat(s) : null;
  }
  const isBlank = (v) => v == null || String(v).trim() === '';
  function cmpVals(a, b, sign) {
    if (isBlank(a) || isBlank(b)) return isBlank(a) === isBlank(b) ? 0 : isBlank(a) ? 1 : -1; // 빈값은 항상 아래
    const na = num(a), nb = num(b);
    if (na != null && nb != null) return sign * (na - nb);
    return sign * String(a).localeCompare(String(b), 'ko');
  }
  function columnIsNumeric(dl, colId) {
    const n = Math.min(dl.getRowCount(), 50);
    let seen = 0;
    for (let i = 0; i < n; i++) {
      const v = dl.getCellData(i, colId);
      if (isBlank(v)) continue;
      if (num(v) == null) return false;
      seen++;
    }
    return seen > 0;
  }
  const fmt = (v) => (typeof v === 'number' ? v.toLocaleString('ko-KR') : v == null ? '' : String(v).trim());

  // ---------- 현재 페이지 정렬 (홈택스 dataList 필터 정렬) ----------
  // 정렬 대상 컬럼 (헤더 이름 기준). 화면에 하나도 없으면 보이는 컬럼 전체를 대상으로 함.
  const SORT_LABELS = ['공급가액', '세액', '공제여부결정'];
  function sortableCols(g) {
    const vis = g.cols.filter((c) => c.visible);
    const picked = SORT_LABELS.map((l) => vis.find((c) => c.label === l)).filter(Boolean);
    return picked.length ? picked : vis;
  }

  // 방향 버튼 문구: 숫자는 큰 순/작은 순, 공제여부는 불공제/공제 먼저
  function dirText(col, dir, numeric) {
    if (dir === 'reset') return '원래 순서';
    if (numeric) return dir === 'desc' ? '▼ 큰 순' : '▲ 작은 순';
    if (/공제여부/.test(col.label)) return dir === 'desc' ? '▼ 불공제 먼저' : '▲ 공제 먼저';
    return dir === 'desc' ? '▼ 내림차순' : '▲ 오름차순';
  }

  function sortCurrent(g, col, dir) {
    try {
      const dl = g.dl;
      dl.clearSortFilter?.();
      if (dir !== 'reset') {
        dl.setFilter({
          type: 'sort',
          sortIndex: col.id,
          sortOrder: dir === 'desc' ? '-1' : '1',
          dataType: columnIsNumeric(dl, col.id) ? 'number' : 'text',
          internal: true,
        });
      }
      markHeader(g, col, dir);
      toast(`${col.label || col.id} ${dirText(col, dir, columnIsNumeric(dl, col.id))} (현재 페이지 ${dl.getRowCount()}건)`);
    } catch (e) {
      console.error(TAG, e);
      toast('정렬 실패: ' + e.message, true);
    }
  }

  // 헤더 정렬 상태는 DOM이 아닌 여기 보관 (홈택스가 정렬 시 헤더를 다시 그리기 때문)
  const sortState = new Map(); // gridId -> { col, dir, sig }
  function markHeader(g, col, dir) {
    if (dir === 'reset' || !col.id) sortState.delete(g.id);
    else sortState.set(g.id, { col: col.id, dir, sig: sigOf(g.dl) });
    paintHeader(g);
  }
  function paintHeader(g) {
    let st = sortState.get(g.id);
    // 새로 조회/페이지 이동으로 데이터가 바뀌면 홈택스가 정렬을 풀므로 상태도 초기화
    if (st && st.sig !== sigOf(g.dl)) { sortState.delete(g.id); st = null; }
    g.el.querySelectorAll('.htx-sort-btn').forEach((b) => {
      const t = st && b.dataset.col === st.col ? (st.dir === 'desc' ? '▼' : '▲') : '⇅';
      if (b.textContent !== t) b.textContent = t;
    });
  }

  function injectHeaderButtons(g) {
    const allowed = new Set(sortableCols(g).map((c) => c.id));
    g.cols.forEach((col) => {
      if (!col.th) return;
      const existing = col.th.querySelector('.htx-sort-btn');
      if (!allowed.has(col.id)) { existing?.remove(); return; }
      if (existing) {
        // 홈택스가 헤더를 다시 그리며 복제된 버튼일 수 있으니 식별자만 갱신
        existing.dataset.grid = g.id;
        existing.dataset.col = col.id;
        return;
      }
      const b = document.createElement('span');
      b.className = 'htx-sort-btn';
      b.dataset.grid = g.id;
      b.dataset.col = col.id;
      b.textContent = '⇅';
      b.title = '현재 페이지 정렬: 내림차순 → 오름차순 → 원래대로';
      b.style.cssText = 'cursor:pointer;margin-left:4px;font-size:11px;color:#1a5fb4;user-select:none;padding:0 2px;';
      const ad = col.th.querySelector('.htx-alldeduct-btn');
      ad ? col.th.insertBefore(b, ad) : col.th.appendChild(b);
    });

    // 공제여부결정 헤더 옆 '모두 공제' 버튼
    const ddc = g.cols.find((c) => c.visible && /공제여부/.test(c.label) && c.th);
    if (ddc) {
      const ex = ddc.th.querySelector('.htx-alldeduct-btn');
      if (ex) ex.dataset.grid = g.id;
    }
    if (ddc && !ddc.th.querySelector('.htx-alldeduct-btn')) {
      const a = document.createElement('span');
      a.className = 'htx-alldeduct-btn';
      a.dataset.grid = g.id;
      a.textContent = '모두 공제';
      a.title = '현재 화면의 변경 가능한 항목을 모두 체크하고 \'공제\'로 바꿉니다. (저장은 [변경하기]를 직접 눌러야 함)';
      a.style.cssText =
        'display:inline-block;cursor:pointer;margin:2px 0 0 4px;padding:1px 6px;font-size:11px;line-height:16px;' +
        'color:#fff;background:#1a5fb4;border-radius:9px;user-select:none;white-space:nowrap;';
      ddc.th.appendChild(a);
    }
    // 예전 버전에서 헤더에 붙였던 버튼 제거
    ddc?.th.querySelector('.htx-allpages-btn')?.remove();
    injectApplyButton(g, !!ddc);
  }

  // [변경하기] 버튼 옆에 붙이는 버튼들
  const APPLY_BTNS = [
    { cls: 'htx-jev-btn', label: 'AI 분류 공제', color: '#1a5fb4', title: '가맹점을 분류해 보여주고, 확인한 항목만 공제로 저장합니다.' },
    { cls: 'htx-allpages-btn', label: '전체 페이지 공제', color: '#c0392b', title: '모든 페이지를 넘겨가며 공제로 바꾸고 [변경하기]까지 저장합니다. (실행 전 확인창이 뜹니다)' },
  ];
  function injectApplyButton(g, hasDdc) {
    const apply = applyBtnOf(g);
    const wrap = apply?.parentElement;
    if (!apply || !wrap || !hasDdc) return;
    let prev = wrap;
    for (const d of APPLY_BTNS) {
      let mine = wrap.parentElement.querySelector(`:scope > .${d.cls}-wrap`);
      if (!mine) {
        mine = document.createElement('span');
        mine.className = `${wrap.className} ${d.cls}-wrap`;
        mine.style.marginLeft = '8px';
        const b = document.createElement('input');
        b.type = 'button';
        b.className = `${apply.className || ''} ${d.cls}`;
        b.value = d.label;
        b.title = d.title;
        b.style.cssText = `background:${d.color} !important;border-color:${d.color} !important;color:#fff !important;`;
        mine.appendChild(b);
        prev.after(mine);
      }
      mine.querySelector('.' + d.cls).dataset.grid = g.id;
      prev = mine;
    }
  }

  // ---------- 현재 화면 모두 공제 ----------
  const TARGET = '공제';
  // 공제여부 선택박스 (마지막 페이지 등에서 남는 숨겨진 빈 행은 제외)
  const ddcSelects = (g) => {
    const n = g.dl.getRowCount();
    return [...g.el.querySelectorAll('tbody select')].filter((s) => {
      if (s.offsetParent === null) return false;
      const m = s.id.match(/_cell_(\d+)_/);
      if (m && +m[1] >= n) return false;
      const o = [...s.options].map((x) => x.text.trim());
      return o.includes('공제') && o.includes('불공제');
    });
  };
  const selText = (s) => s.options[s.selectedIndex]?.text.trim();
  const applyBtnOf = (g) => document.getElementById(g.id.slice(0, g.id.lastIndexOf('_') + 1) + 'trigger19');

  // 선택박스가 속한 행의 데이터
  const rowOf = (g, s) => {
    const m = (s.id + ' ' + (s.closest('td')?.id || '')).match(/_cell_(\d+)_/);
    if (!m) throw new Error('행 번호를 읽지 못했습니다');
    return g.dl.getRowJSON(+m[1]);
  };

  // 현재 페이지 상태만 읽기 (체크/변경 없음). want(row)가 있으면 해당 행만 센다
  function scanPage(g, want) {
    let toChange = 0, locked = 0, already = 0;
    for (const s of ddcSelects(g)) {
      if (want && !want(rowOf(g, s))) continue;
      const cb = s.closest('tr')?.querySelector('input[type=checkbox]');
      if (cb?.disabled) locked++;
      else if (selText(s) === TARGET) already++;
      else toChange++;
    }
    return { toChange, locked, already };
  }

  // 현재 페이지: 전체선택 → 변경 가능한 항목을 '공제'로. (저장은 하지 않음)
  async function deductCurrentPage(g) {
    const hdr = document.getElementById(g.id + '__chk') || g.el.querySelector('thead [id$="__chk"]');
    const hin = hdr?.querySelector('input[type=checkbox]');
    if (hin && !hin.checked) {
      const lab = [...hdr.querySelectorAll('label')].find((l) => l.textContent.trim() === '전체선택') || hdr.querySelector('label');
      (lab || hin).click();
      await sleep(500);
    }
    const sels = ddcSelects(g);
    if (!sels.length) throw new Error('공제여부 선택박스를 찾지 못했습니다');
    let changed = 0, already = 0, locked = 0;
    for (const s of sels) {
      if (s.disabled) { locked++; continue; }
      if (selText(s) === TARGET) { already++; continue; }
      const opt = [...s.options].find((x) => x.text.trim() === TARGET);
      s.value = opt.value;
      s.dispatchEvent(new Event('input', { bubbles: true }));
      s.dispatchEvent(new Event('change', { bubbles: true }));
      changed++;
      await sleep(20);
    }
    return { changed, already, locked };
  }

  // 현재 페이지: want(row)인 행만 하나씩 체크해서 '공제'로. (저장은 하지 않음)
  async function deductRows(g, want) {
    let changed = 0;
    for (const s0 of ddcSelects(g)) {
      if (!want(rowOf(g, s0))) continue;
      const cb = s0.closest('tr')?.querySelector('input[type=checkbox]');
      if (!cb || cb.disabled || selText(s0) === TARGET) continue;
      if (!cb.checked) cb.click();
      let s = s0;
      for (let t = 0; t < 20; t++) {
        s = (s0.id && document.getElementById(s0.id)) || s0;
        if (!s.disabled) break;
        await sleep(100);
      }
      if (s.disabled) throw new Error('행을 체크해도 공제여부가 열리지 않습니다');
      s.value = [...s.options].find((x) => x.text.trim() === TARGET).value;
      s.dispatchEvent(new Event('input', { bubbles: true }));
      s.dispatchEvent(new Event('change', { bubbles: true }));
      changed++;
      await sleep(20);
    }
    return { changed };
  }

  async function makeAllDeduct(g) {
    if (busy) return;
    busy = true;
    try {
      const { changed, already, locked } = await deductCurrentPage(g);
      toast(`공제로 변경 ${changed}건 · 이미 공제 ${already}건 · 변경불가 ${locked}건  →  아래 [변경하기]를 눌러야 저장됩니다`, false, false, 7000);
      const apply = applyBtnOf(g);
      if (apply && changed) {
        apply.style.outline = '3px solid #f5a623';
        apply.style.outlineOffset = '2px';
        setTimeout(() => { apply.style.outline = ''; apply.style.outlineOffset = ''; }, 6000);
      }
    } catch (e) {
      console.error(TAG, e);
      toast('모두 공제 실패: ' + e.message, true);
    } finally {
      busy = false;
    }
  }

  // ---------- 전체 페이지 공제 + 저장 ----------
  // 홈택스 자체 팝업(w2window)의 '확인' 버튼
  const visibleConfirmBtns = () =>
    [...document.querySelectorAll('[class*="w2window"] input.w2trigger, [class*="w2window"] button')].filter(
      (b) => b.offsetParent !== null && ((b.value || b.textContent || '').trim() === '확인')
    );
  const popupText = (btn) => {
    const w = btn.closest('[class*="w2window"]');
    return (w?.querySelector('.pop_cbox')?.textContent || w?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  };

  // [변경하기] 클릭 → 확인 팝업 처리 → 저장 후 재조회 완료까지 대기
  async function clickApplyAndConfirm(g, log) {
    const apply = applyBtnOf(g);
    if (!apply) throw new Error('[변경하기] 버튼(trigger19)을 찾지 못했습니다');
    const dl = g.dl;
    // 네이티브 confirm/alert 이 뜨면 자동 확인 (사용자가 실행 전 확인창에서 승인함)
    const oc = window.confirm, oa = window.alert;
    const msgs = [];
    window.confirm = (m) => { msgs.push(String(m)); return true; };
    window.alert = (m) => { msgs.push(String(m)); };
    try {
      apply.click();
      const t0 = Date.now();
      let quietSince = 0;
      while (Date.now() - t0 < 30000) {
        await sleep(300);
        const btns = visibleConfirmBtns();
        if (btns.length) {
          msgs.push(popupText(btns[0]));
          btns[0].click();
          quietSince = 0;
          continue;
        }
        const saved = !(dl.getModifiedIndex?.().length);
        if (saved) {
          if (!quietSince) quietSince = Date.now();
          if (Date.now() - quietSince > 1200) break; // 팝업 없이 1.2초 + 수정행 0 → 완료
        }
      }
      if (dl.getModifiedIndex?.().length) throw new Error('저장이 확인되지 않았습니다 (수정 상태가 남아 있음)');
    } finally {
      window.confirm = oc;
      window.alert = oa;
      msgs.filter(Boolean).forEach((m) => log('  └ 홈택스: ' + m));
    }
  }

  async function scanAllPages(g, onProgress, onPage) {
    const pg = findPageList(g.el);
    const total = pg ? pg.comp.getCount() : 1;
    const start = pg ? pg.comp.getSelectedIndex() : 1;
    const sum = { toChange: 0, locked: 0, already: 0, pages: total, pagesWithWork: 0 };
    try {
      for (let i = 1; i <= total; i++) {
        onProgress?.(i, total);
        if (pg) await goPage(pg, g.dl, i);
        const r = scanPage(g);
        onPage?.();
        sum.toChange += r.toChange; sum.locked += r.locked; sum.already += r.already;
        if (r.toChange) sum.pagesWithWork++;
      }
    } finally {
      if (pg) { try { await goPage(pg, g.dl, start); } catch (_) {} }
    }
    return sum;
  }

  let stopReq = false;
  async function runAllPagesDeduct(g, ui, want) {
    const dl = g.dl;
    let applied = 0, savedPages = 0;
    let p = 1, guard = 0, lastStuck = null;
    while (!stopReq && guard++ < 1000) {
      const pg = findPageList(g.el);
      const total = pg ? pg.comp.getCount() : 1;
      if (p > total) break;
      if (pg) await goPage(pg, dl, p);
      const r = scanPage(g, want);
      ui.progress(`${p}/${total}페이지 확인 중 · 저장 ${applied}건`);
      if (!r.toChange) { p++; continue; }
      // 같은 페이지가 저장 후에도 그대로면 무한반복 방지
      const key = p + ':' + sigOf(dl) + ':' + r.toChange;
      if (key === lastStuck) throw new Error(`${p}페이지가 저장 후에도 바뀌지 않습니다. 중단합니다.`);
      lastStuck = key;

      const d = want ? await deductRows(g, want) : await deductCurrentPage(g);
      ui.log(`${p}페이지: 공제로 ${d.changed}건 변경 → [변경하기]`);
      await clickApplyAndConfirm(g, ui.log);
      applied += d.changed;
      savedPages++;
      ui.log(`${p}페이지 저장 완료 (누적 ${applied}건)`);
      // 조회조건이 '불공제대상'이면 저장된 항목이 목록에서 빠지므로 같은 페이지를 다시 확인
    }
    return { applied, savedPages, stopped: stopReq };
  }

  function openAllPagesDialog(g) {
    if (busy) return;
    ensureUI();
    root.querySelector('.ov')?.remove();
    const ov = document.createElement('div');
    ov.className = 'ov';
    ov.innerHTML = `
      <div class="modal small">
        <div class="mh"><b>전체 페이지 공제 처리</b></div>
        <div class="body"><div class="msg">전체 페이지를 확인하는 중...</div><div class="log"></div></div>
        <div class="ft"><button class="b go q" disabled>진행</button><button class="b x">취소</button></div>
      </div>`;
    root.appendChild(ov);
    const msg = ov.querySelector('.msg'), logEl = ov.querySelector('.log');
    const go = ov.querySelector('.go'), x = ov.querySelector('.x');
    const log = (t) => { const d = document.createElement('div'); d.textContent = t; logEl.appendChild(d); logEl.scrollTop = logEl.scrollHeight; };
    let phase = 'scan';
    x.onclick = () => {
      if (phase === 'run') { stopReq = true; x.disabled = true; x.textContent = '중지 요청됨'; return; }
      if (phase !== 'scan') ov.remove();
    };

    // 체크박스를 눌렀다 떼기만 해도 홈택스는 '수정됨'으로 기억함 → 저장 안 된 변경이 있으면 재조회로 초기화할지 물어봄
    const modCount = g.dl.getModifiedIndex?.().length || 0;
    if (modCount) {
      phase = 'confirm';
      msg.textContent = `저장하지 않은 변경(체크 포함)이 ${modCount}건 있습니다. [조회]로 초기화한 뒤 전체 페이지를 확인할까요? (저장 안 된 변경은 사라집니다)`;
      go.disabled = false;
      go.textContent = '조회로 초기화 후 계속';
      go.onclick = async () => {
        go.disabled = true;
        go.textContent = '진행';
        phase = 'scan';
        busy = true;
        msg.textContent = '조회로 초기화하는 중...';
        try {
          await requery(g);
        } catch (e) {
          busy = false;
          phase = 'done';
          msg.textContent = '초기화 실패: ' + e.message;
          x.textContent = '닫기';
          return;
        }
        startScan();
      };
      return;
    }
    busy = true;
    startScan();

    function startScan() {
    g.dl.clearSortFilter?.();
    scanAllPages(g, (i, n) => (msg.textContent = `전체 페이지 확인 중... ${i}/${n}`))
      .then((sum) => {
        busy = false;
        phase = 'confirm';
        if (!sum.toChange) {
          msg.textContent = `전체 ${sum.pages}페이지를 확인했습니다. 공제로 바꿀 항목이 없습니다. (이미 공제 ${sum.already}건 · 변경불가 ${sum.locked}건)`;
          x.textContent = '닫기';
          go.remove();
          return;
        }
        msg.innerHTML = '';
        const lines = [
          `전체 ${sum.pages}페이지 중 ${sum.pagesWithWork}페이지에서`,
          `■ 공제로 바꿀 항목: ${sum.toChange}건`,
          `· 이미 공제: ${sum.already}건 · 변경불가(당연불공제 등): ${sum.locked}건`,
          '',
          '[진행]을 누르면 페이지마다 전체선택 → 공제로 변경 → [변경하기]를 누르고 확인창까지 자동으로 처리합니다.',
          '홈택스에 바로 저장되며, 되돌리려면 직접 불공제로 바꿔야 합니다.',
        ];
        lines.forEach((t) => { const d = document.createElement('div'); d.textContent = t || ' '; if (t.startsWith('■')) d.style.fontWeight = '700'; msg.appendChild(d); });
        go.disabled = false;
        go.onclick = async () => {
          phase = 'run';
          stopReq = false;
          busy = true;
          go.remove();
          x.textContent = '중지';
          msg.textContent = '처리 중... (창을 닫거나 화면을 이동하지 마세요)';
          try {
            const r = await runAllPagesDeduct(g, { log, progress: (t) => (msg.textContent = '처리 중... ' + t) });
            msg.textContent = r.stopped
              ? `중지했습니다. 지금까지 ${r.savedPages}번 저장, 공제로 ${r.applied}건 변경.`
              : `완료했습니다. ${r.savedPages}번 저장, 공제로 ${r.applied}건 변경.`;
          } catch (e) {
            console.error(TAG, e);
            msg.textContent = '중단됨: ' + e.message;
            log('오류: ' + e.message);
          } finally {
            busy = false;
            phase = 'done';
            x.disabled = false;
            x.textContent = '닫기';
          }
        };
      })
      .catch((e) => {
        busy = false;
        phase = 'done';
        msg.textContent = '확인 실패: ' + e.message;
        x.textContent = '닫기';
      });
    }
  }

  // ---------- AI(JEV) 분류 공제 ----------
  // 결제대행사(PG/VAN/간편결제)는 AI에 묻지 않고 여기서 판별한다
  const PG_NAME = /나이스(정보통신|페이먼츠)|토스페이먼츠|비바리퍼블리카|한국정보통신|케이씨피|KCP|네이버파이낸셜|카카오페이|쿠팡페이|이니시스|케이지파이낸셜|모빌리언스|헥토파이낸셜|갤럭시아머니트리|코페이|다날|스마트로|페이레터|한국결제네트웍스|NICEPAY/i;
  const PG_INDUSTRY = /결제대행|전자지급|전자금융업|전자결제/;
  const isPg = (m) => PG_NAME.test(m.name.replace(/\s/g, '')) || PG_INDUSTRY.test(m.industry.replace(/\s/g, ''));

  const MIN_P = 0.9; // 이 확률 미만이면 자동 선택하지 않음
  const CATS = {
    office_it: ['통신·IT·사무', 'yes'],
    meal_cafe: ['식비·카페', 'ask'],
    grocery: ['편의점·마트', 'ask'],
    household: ['생활용품·소매', 'ask'],
    transport: ['교통·주차', 'ask'],
    rent_facility: ['임대·관리비', 'ask'],
    payment_agent: ['결제대행 추정', 'ask'],
    other: ['기타', 'ask'],
    medical: ['병원·약국', 'no'],
    leisure: ['여가', 'no'],
    finance: ['금융·보험', 'no'],
  };
  const VERDICT = { yes: '공제 후보', ask: '직접 확인', no: '불공제 권장' };

  const str = (v) => String(v ?? '').trim();
  const merchantKey = (r) => [r.mrntTxprDscmNoEncCntn, r.mrntTxprNm, r.bcNm, r.tfbNm].map(str).join('|');

  // 거래 1건 식별 (날짜·카드·금액까지 같은 거래는 구분할 수 없어 한 줄로 묶는다)
  const itemKey = (r) => [merchantKey(r), r.aprvDt, r.busnCrdCardNoEncCntn, r.splCft, r.vaTxamt, r.totaTrsAmt].map(str).join('|');
  const fmtDate = (v) => str(v).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const total = (arr, k) => arr.reduce((a, m) => a + m[k], 0);

  // bridge.js를 거쳐 background.js에 요청
  let reqSeq = 0;
  function callExt(type, payload, timeout = 120000) {
    return new Promise((resolve, reject) => {
      const id = `${Date.now()}-${++reqSeq}`;
      const done = (f, v) => { clearTimeout(timer); window.removeEventListener('message', on); f(v); };
      const on = (e) => {
        if (e.source !== window || e.data?.__htxJev !== 'res' || e.data.id !== id) return;
        e.data.ok ? done(resolve, e.data.data) : done(reject, new Error(e.data.error));
      };
      const timer = setTimeout(() => done(reject, new Error('확장 응답이 없습니다. 홈택스 페이지를 새로고침하세요')), timeout);
      window.addEventListener('message', on);
      window.postMessage({ __htxJev: 'req', id, type, payload }, location.origin);
    });
  }

  function openJevDialog(g) {
    if (busy) return;
    ensureUI();
    root.querySelector('.ov')?.remove();
    const ov = document.createElement('div');
    ov.className = 'ov';
    ov.innerHTML = `
      <div class="modal small jev">
        <div class="mh"><b>AI 분류 공제</b></div>
        <div class="body">
          <div class="msg"></div>
          <label class="opt" hidden><input type="checkbox" class="pg" checked> <span></span></label>
          <div class="res"></div><div class="log"></div>
        </div>
        <div class="ft"><button class="b go q" hidden></button><button class="b x">닫기</button></div>
      </div>`;
    root.appendChild(ov);
    const $ = (q) => ov.querySelector(q);
    const msg = $('.msg'), go = $('.go'), x = $('.x'), opt = $('.opt'), pgBox = $('.pg'), logEl = $('.log');
    const log = (t) => { const d = document.createElement('div'); d.textContent = t; logEl.appendChild(d); logEl.scrollTop = logEl.scrollHeight; };
    const setGo = (label, fn) => { go.hidden = !label; go.disabled = false; go.textContent = label || ''; go.onclick = fn || null; };
    const fail = (e) => { console.error(TAG, e); msg.textContent = '중단됨: ' + e.message; setGo(); };
    let running = false;
    // 화면을 자동으로 넘기는 동안에는 닫지 못하게 하고, 저장 중에는 중지 요청만 받는다
    const work = async (fn) => {
      busy = true;
      x.disabled = true;
      try { await fn(); } catch (e) { fail(e); } finally { busy = false; running = false; x.disabled = false; x.textContent = '닫기'; }
    };
    x.onclick = () => {
      if (running) { stopReq = true; x.disabled = true; x.textContent = '중지 요청됨'; return; }
      ov.remove();
    };

    const merchants = new Map();
    const modCount = g.dl.getModifiedIndex?.().length || 0;
    if (modCount) {
      msg.textContent = `저장하지 않은 변경(체크 포함)이 ${modCount}건 있습니다. [조회]로 초기화한 뒤 계속할까요? (저장 안 된 변경은 사라집니다)`;
      setGo('조회로 초기화 후 계속', () => { setGo(); msg.textContent = '조회로 초기화하는 중...'; work(async () => { await requery(g); await scan(); }); });
    } else work(scan);

    async function scan() {
      g.dl.clearSortFilter?.();
      const sum = await scanAllPages(g, (i, n) => (msg.textContent = `전체 페이지 확인 중... ${i}/${n}`), () => {
        for (const s of ddcSelects(g)) {
          const cb = s.closest('tr')?.querySelector('input[type=checkbox]');
          if (cb?.disabled || selText(s) === TARGET) continue;
          const r = rowOf(g, s);
          const k = merchantKey(r);
          let m = merchants.get(k);
          if (!m) merchants.set(k, (m = { key: k, name: str(r.mrntTxprNm), sector: str(r.bcNm), industry: str(r.tfbNm), n: 0, sum: 0, items: [] }));
          const amt = Number(String(r.totaTrsAmt ?? 0).replace(/,/g, '')) || 0;
          const ik = itemKey(r);
          let it = m.items.find((v) => v.key === ik);
          if (!it) m.items.push((it = { key: ik, date: fmtDate(r.aprvDt), n: 0, sum: 0, on: false }));
          it.n++; it.sum += amt;
          m.n++; m.sum += amt;
        }
      });
      if (!merchants.size) {
        msg.textContent = `바꿀 항목이 없습니다. (이미 공제 ${sum.already}건 · 변경불가 ${sum.locked}건)`;
        return;
      }
      intro(sum);
    }

    function intro(sum) {
      const list = [...merchants.values()];
      list.forEach((m) => (m.pg = isPg(m)));
      const pgs = list.filter((m) => m.pg), rest = list.filter((m) => !m.pg);
      opt.hidden = false;
      pgs.forEach((m) => { m.label = '결제대행사'; setOn(m, true); });
      pgs.sort((a, b) => b.sum - a.sum);
      const optText = opt.querySelector('span');
      const tb = merchantTable(pgs, () => {
        const its = pgs.flatMap((m) => m.items), on = its.filter((v) => v.on);
        pgBox.checked = on.length > 0 && on.length === its.length;
        pgBox.indeterminate = on.length > 0 && on.length < its.length;
        optText.textContent = `결제대행사는 AI 판단 없이 전부 공제 (${total(its, 'n')}건 중 ${total(on, 'n')}건 선택 · ${won(total(on, 'sum'))}원)`;
      });
      pgBox.onchange = () => { pgs.forEach((m) => setOn(m, pgBox.checked)); tb.refresh(); };
      opt.hidden = !pgs.length;
      if (pgs.length) { $('.modal').classList.remove('small'); $('.res').replaceChildren(tb.el); }
      msg.textContent =
        `불공제 ${sum.toChange}건 (가맹점 ${list.length}곳)을 찾았습니다. 결제대행사를 뺀 ${rest.length}곳의 가맹점명·업태·업종을 AI로 보내 분류합니다. 결과를 확인한 뒤에 저장합니다. 가맹점 줄을 누르면 거래 내역이 펼쳐집니다.`;
      setGo(rest.length ? '분류 시작' : '계속', () => {
        setGo();
        opt.hidden = true;
        $('.res').replaceChildren();
        work(() => classifyAll(list, rest));
      });
    }

    async function classifyAll(list, targets) {
      for (let i = 0; i < targets.length; i += 8) {
        msg.textContent = `분류 중... ${i}/${targets.length}곳`;
        const part = targets.slice(i, i + 8);
        try {
          const out = await callExt('classify', part.map(({ name, sector, industry }) => ({ name, sector, industry })));
          part.forEach((m, j) => (m.ai = out[j]));
        } catch (e) {
          // 한도 초과·서버 장애여도 결제대행사와 이미 분류된 곳은 계속 처리할 수 있게 한다
          targets.slice(i).forEach((m) => (m.ai = { error: e.message }));
          break;
        }
      }
      for (const m of list) {
        if (m.pg) {
          m.verdict = m.items.some((v) => v.on) ? '공제 (옵션)' : VERDICT.ask;
        } else if (!m.ai || m.ai.error) {
          m.label = m.ai ? '분류 실패' : '분류 안 함';
          m.verdict = m.ai?.error || VERDICT.ask;
          setOn(m, false);
        } else {
          const [label, v] = CATS[m.ai.category];
          const sure = m.ai.p >= MIN_P;
          m.label = `${label} ${Math.round(m.ai.p * 100)}%`;
          m.verdict = sure ? VERDICT[v] : VERDICT.ask;
          setOn(m, sure && v === 'yes');
        }
      }
      review(list);
    }

    function setOn(m, v) { m.items.forEach((it) => (it.on = v)); }

    // 가맹점 행 + 펼치면 거래 행. 체크는 양쪽 모두 가능하고 선택 상태는 거래(items)에만 보관한다
    function merchantTable(list, onChange) {
      const el = document.createElement('table');
      el.innerHTML = '<thead><tr><th>공제</th><th>가맹점명 / 승인일자</th><th>업종</th><th>건수</th><th>합계</th><th>분류</th><th>판정</th></tr></thead>';
      const painters = [];
      const refresh = () => { painters.forEach((f) => f()); onChange(); };
      const addRow = (body, cells, cls, onCheck, onRow) => {
        const tr = body.insertRow();
        tr.className = cls;
        const c = document.createElement('input');
        c.type = 'checkbox';
        c.onchange = () => { onCheck(c.checked); refresh(); };
        tr.insertCell().appendChild(c);
        cells.forEach((v, i) => {
          const td = tr.insertCell();
          td.textContent = v;
          if (i === 2 || i === 3) td.className = 'n';
        });
        tr.onclick = (e) => { if (e.target !== c) (onRow || (() => c.click()))(); };
        return { tr, c };
      };
      for (const m of list) {
        const body = el.createTBody();
        let shown = false;
        const head = addRow(body, [m.name, m.industry, m.n, won(m.sum), m.label || '', m.verdict || ''], 'mrow', (v) => setOn(m, v), () => { shown = !shown; show(); });
        const subs = [...m.items].sort((a, b) => b.date.localeCompare(a.date)).map((it) => {
          const r = addRow(body, [it.date + (it.sum < 0 ? ' (취소)' : ''), '', it.n, won(it.sum), '', ''], 'irow', (v) => (it.on = v));
          painters.push(() => (r.c.checked = it.on));
          return r.tr;
        });
        const show = () => { head.tr.cells[1].dataset.arrow = shown ? '▾ ' : '▸ '; subs.forEach((t) => (t.hidden = !shown)); };
        show();
        painters.push(() => {
          const k = m.items.filter((v) => v.on).length;
          head.c.checked = k === m.items.length;
          head.c.indeterminate = k > 0 && k < m.items.length;
        });
      }
      refresh();
      return { el, refresh };
    }

    function review(list) {
      $('.modal').classList.remove('small');
      msg.textContent = '체크한 거래만 공제로 저장합니다. 가맹점 줄을 누르면 거래 내역이 펼쳐집니다.';
      const some = (m) => +m.items.some((v) => v.on);
      list.sort((a, b) => some(b) - some(a) || b.sum - a.sum);
      const tb = merchantTable(list, () => {
        const on = list.flatMap((m) => m.items).filter((v) => v.on);
        setGo(`선택한 ${total(on, 'n')}건 공제로 저장`, () => save(new Set(on.map((v) => v.key)), $('.res table')));
        go.disabled = !on.length;
      });
      $('.res').replaceChildren(tb.el);
    }

    function save(keys, tb) {
      setGo();
      tb.remove();
      $('.modal').classList.add('small');
      stopReq = false;
      work(async () => {
        running = true;
        x.disabled = false;
        x.textContent = '중지';
        const r = await runAllPagesDeduct(
          g,
          { log, progress: (t) => (msg.textContent = '저장 중... (화면을 이동하지 마세요) ' + t) },
          (row) => keys.has(itemKey(row))
        );
        msg.textContent = `${r.stopped ? '중지했습니다' : '완료했습니다'}. 공제로 ${r.applied}건 저장.`;
      });
    }
  }
  const won = (n) => n.toLocaleString('ko-KR');

  // [조회] 버튼을 눌러 다시 불러오고, 수정 상태가 0이 될 때까지 대기
  async function requery(g) {
    const btn = document.getElementById(g.id.slice(0, g.id.lastIndexOf('_') + 1) + 'btnSearch');
    if (!btn) throw new Error('[조회] 버튼을 찾지 못했습니다');
    const sig = sigOf(g.dl);
    btn.click();
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      await sleep(200);
      if (!g.dl.getModifiedIndex?.().length && sigOf(g.dl) !== sig) break;
    }
    await sleep(500);
    if (g.dl.getModifiedIndex?.().length) throw new Error('조회 후에도 수정 상태가 남아 있습니다');
  }
  const dlModified = (g) => !!g.dl.getModifiedIndex?.().length;

  // 클릭 시점에 그리드/컬럼을 다시 찾아서 처리 (버튼 요소가 복제·교체돼도 동작)
  document.addEventListener('click', (e) => {
    const ap = e.target instanceof Element && e.target.closest('.htx-allpages-btn');
    if (ap) {
      e.stopImmediatePropagation();
      e.preventDefault();
      const g = findGrids().find((x) => x.id === ap.dataset.grid);
      if (g) openAllPagesDialog(g);
      return;
    }
    const jv = e.target instanceof Element && e.target.closest('.htx-jev-btn');
    if (jv) {
      e.stopImmediatePropagation();
      e.preventDefault();
      const g = findGrids().find((x) => x.id === jv.dataset.grid);
      if (g) openJevDialog(g);
      return;
    }
    const a = e.target instanceof Element && e.target.closest('.htx-alldeduct-btn');
    if (a) {
      e.stopImmediatePropagation();
      e.preventDefault();
      const g = findGrids().find((x) => x.id === a.dataset.grid);
      if (g) makeAllDeduct(g);
      return;
    }
    const b = e.target instanceof Element && e.target.closest('.htx-sort-btn');
    if (!b) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    const g = findGrids().find((x) => x.id === b.dataset.grid);
    const col = g?.cols.find((c) => c.id === b.dataset.col);
    if (!g || !col) return;
    const st = sortState.get(g.id);
    const cur = st && st.sig === sigOf(g.dl) && st.col === col.id ? st.dir : '';
    sortCurrent(g, col, cur === '' ? 'desc' : cur === 'desc' ? 'asc' : 'reset');
  }, true);

  // ---------- 전체 페이지 수집 ----------
  const sigOf = (dl) => dl.getRowCount() + '|' + (dl.getRowCount() ? JSON.stringify(dl.getRowJSON(0)) : '');

  async function waitChange(dl, sig, cond, timeout = 10000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      await sleep(150);
      if (sigOf(dl) !== sig && cond()) {
        await sleep(100);
        return true;
      }
    }
    return false;
  }

  // 페이지 번호가 슬라이딩 방식([1,2,3,4,5,13] → [1,9..13])이라
  // 목표 번호가 안 보이면 보이는 번호 중 목표에 가장 가까운 번호로 먼저 이동한다.
  async function clickAndWait(pg, dl, a) {
    const target = +a.dataset.index;
    const sig = sigOf(dl);
    a.click();
    const ok = await waitChange(dl, sig, () => pg.comp.getSelectedIndex() === target);
    if (!ok && pg.comp.getSelectedIndex() !== target) throw new Error(`${target}페이지 이동 실패`);
  }

  async function goPage(pg, dl, i) {
    for (let t = 0; t < 30; t++) {
      const cur = pg.comp.getSelectedIndex();
      if (cur === i) return;
      const links = [...pg.el.querySelectorAll('a[data-index]')];
      const exact = links.find((a) => +a.dataset.index === i);
      if (exact) return clickAndWait(pg, dl, exact);
      const step = links
        .filter((a) => +a.dataset.index !== cur)
        .sort((a, b) => Math.abs(+a.dataset.index - i) - Math.abs(+b.dataset.index - i))[0];
      if (!step || Math.abs(+step.dataset.index - i) >= Math.abs(cur - i)) {
        // 더 가까워질 번호가 없으면 이전/다음(한 페이지씩) 버튼
        const btn = pg.el.querySelector(i > cur ? '[id$="nextPage_btn"]' : '[id$="prevPage_btn"]');
        if (!btn) break;
        const sig = sigOf(dl);
        btn.click();
        await waitChange(dl, sig, () => pg.comp.getSelectedIndex() !== cur, 4000);
        if (pg.comp.getSelectedIndex() === cur) break;
      } else {
        await clickAndWait(pg, dl, step);
      }
    }
    throw new Error(`${i}페이지로 이동하지 못했습니다`);
  }

  let busy = false;
  async function collectAll(g) {
    if (busy) return null;
    const pg = findPageList(g.el);
    const dl = g.dl;
    if (dl.getModifiedIndex?.().length) {
      toast('변경한 내용이 있습니다. 먼저 저장(반영)한 뒤 전체 보기를 사용하세요.', true);
      return null;
    }
    dl.clearSortFilter?.();
    const rowsOf = (page) => {
      const out = [];
      for (let r = 0; r < dl.getRowCount(); r++) out.push({ __page: page, __row: r, ...dl.getRowJSON(r) });
      return out;
    };
    if (!pg || pg.comp.getCount() <= 1) return rowsOf(pg ? pg.comp.getSelectedIndex() || 1 : 1);

    busy = true;
    const total = pg.comp.getCount();
    const start = pg.comp.getSelectedIndex();
    const all = [];
    try {
      for (let i = 1; i <= total; i++) {
        toast(`전체 페이지 수집 중... ${i}/${total}`, false, true);
        await goPage(pg, dl, i);
        all.push(...rowsOf(i));
      }
    } finally {
      try { await goPage(pg, dl, start); } catch (_) {}
      busy = false;
    }
    return all;
  }

  // ---------- UI ----------
  let host, root;
  function ensureUI() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'htx-sort-host';
    host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;';
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        * { box-sizing:border-box; font-family:-apple-system,"Malgun Gothic",sans-serif; font-size:13px; }
        .fab { background:#1a5fb4; color:#fff; border:0; border-radius:20px; padding:9px 14px; cursor:pointer; box-shadow:0 2px 8px rgba(0,0,0,.25); }
        .panel { display:none; position:absolute; right:0; bottom:46px; width:380px; max-height:70vh; overflow:auto;
                 background:#fff; border:1px solid #ccc; border-radius:8px; box-shadow:0 4px 16px rgba(0,0,0,.2); padding:12px; }
        .panel.open { display:block; }
        .grid { border-top:1px solid #eee; padding:8px 0; }
        .gid { color:#666; font-size:11px; margin-bottom:6px; }
        .sec { font-weight:600; margin:8px 0 2px; font-size:12px; color:#333; }
        select { width:100%; padding:5px; margin-bottom:6px; }
        .seg { display:flex; gap:0; margin-bottom:4px; }
        .seg button { flex:1; padding:6px 4px; border:1px solid #1a5fb4; background:#fff; color:#1a5fb4; cursor:pointer; margin-left:-1px; }
        .seg button:first-child { border-radius:4px 0 0 4px; margin-left:0; }
        .seg button:last-child { border-radius:0 4px 4px 0; }
        .seg button.on { background:#1a5fb4; color:#fff; }
        button.b { padding:5px 9px; margin:2px 2px 0 0; border:1px solid #bbb; background:#f7f7f7; border-radius:4px; cursor:pointer; }
        button.q { background:#e8f0fb; border-color:#1a5fb4; color:#1a5fb4; }
        .hint { color:#888; font-size:11px; margin-top:6px; line-height:1.5; }
        .toast { position:absolute; right:0; bottom:46px; background:#333; color:#fff; padding:8px 12px; border-radius:6px; width:max-content; max-width:420px; line-height:1.5; display:none; }
        .toast.err { background:#b3261e; }
        .ov { position:fixed; inset:0; background:rgba(0,0,0,.35); display:flex; align-items:center; justify-content:center; }
        .modal { background:#fff; width:min(1100px,94vw); height:86vh; border-radius:8px; display:flex; flex-direction:column; overflow:hidden; }
        .mh { padding:10px 14px; border-bottom:1px solid #ddd; display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
        .mh b { font-size:15px; margin-right:auto; }
        .mh select { width:auto; margin:0; }
        .modal.small { width:min(520px,94vw); height:auto; max-height:80vh; }
        .modal .body { padding:14px; overflow:auto; }
        .modal .msg { line-height:1.7; }
        .modal .opt { display:block; margin-top:12px; padding:10px; background:#f5f8fc; border-radius:4px; cursor:pointer; }
        .modal .res { margin-top:10px; }
        .mrow td { font-weight:600; background:#fafbfc; }
        .mrow td[data-arrow]::before { content:attr(data-arrow); color:#1a5fb4; }
        .irow td { color:#444; }
        .irow td:nth-child(1), .irow td:nth-child(2) { padding-left:26px; }
        .modal.jev .body { flex:1; }
        [hidden] { display:none !important; }
        .modal .log { margin-top:10px; max-height:240px; overflow:auto; font-size:12px; color:#444; background:#f7f7f7; border-radius:4px; padding:0 8px; }
        .modal .log:empty { display:none; }
        .modal .ft { padding:10px 14px; border-top:1px solid #ddd; text-align:right; }
        .sum { padding:6px 14px; background:#f5f8fc; font-size:12px; color:#333; border-bottom:1px solid #e3e8ef; }
        .tw { flex:1; overflow:auto; }
        table { border-collapse:collapse; width:100%; }
        th, td { border-bottom:1px solid #eee; padding:5px 8px; white-space:nowrap; font-size:12px; }
        th { position:sticky; top:0; background:#f3f5f8; cursor:pointer; text-align:left; }
        td.n { text-align:right; font-variant-numeric:tabular-nums; }
        tbody tr:hover td { background:#fffbe6; cursor:pointer; }
      </style>
      <div class="toast"></div>
      <div class="panel"></div>
      <button class="fab">⇅ 정렬</button>`;
    root.querySelector('.fab').onclick = () => {
      const p = root.querySelector('.panel');
      p.classList.toggle('open');
      if (p.classList.contains('open')) renderPanel();
    };
    document.body.appendChild(host);
  }

  const pickSupply = (cols) =>
    cols.find((c) => /^공급가액$/.test(c.label)) || cols.find((c) => /공급가액/.test(c.label)) || cols.find((c) => /splCft|sply/i.test(c.id));

  function renderPanel() {
    const p = root.querySelector('.panel');
    const grids = findGrids();
    p.innerHTML = '<b>홈택스 그리드 정렬</b>';
    if (!grids.length) {
      p.insertAdjacentHTML('beforeend', '<div class="hint">화면에 표시된 그리드가 없습니다. 먼저 [조회]를 눌러 주세요.</div>');
      return;
    }
    grids.forEach((g) => {
      const box = document.createElement('div');
      box.className = 'grid';
      const pg = findPageList(g.el);
      const pages = pg ? pg.comp.getCount() : 1;
      const gid = document.createElement('div');
      gid.className = 'gid';
      gid.textContent = `${g.id.replace(/^mf_txppWframe_/, '')} · 현재 페이지 ${g.dl.getRowCount()}건 · 총 ${pages}페이지`;
      box.appendChild(gid);

      const scols = sortableCols(g);
      let picked = pickSupply(scols) || scols[0];
      const pick = () => picked;
      const isNum = (c) => columnIsNumeric(g.dl, c.id);

      const seg = document.createElement('div');
      seg.className = 'seg';
      scols.forEach((c) => {
        const b = document.createElement('button');
        b.textContent = c.label || c.id;
        b.onclick = () => { picked = c; refresh(); };
        b.dataset.col = c.id;
        seg.appendChild(b);
      });
      box.appendChild(seg);

      const dirBtns = [];
      const mk = (text, fn, cls = '', dir) => {
        const b = document.createElement('button');
        b.className = 'b ' + cls;
        b.textContent = text;
        b.onclick = fn;
        if (dir) dirBtns.push([b, dir]);
        box.appendChild(b);
      };
      const refresh = () => {
        seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.col === picked.id));
        dirBtns.forEach(([b, d]) => (b.textContent = dirText(picked, d, isNum(picked))));
      };
      const sec = (t) => {
        const d = document.createElement('div');
        d.className = 'sec';
        d.textContent = t;
        box.appendChild(d);
      };

      sec('현재 페이지');
      mk('', () => sortCurrent(g, pick(), 'desc'), '', 'desc');
      mk('', () => sortCurrent(g, pick(), 'asc'), '', 'asc');
      mk('원래대로', () => sortCurrent(g, pick(), 'reset'));

      sec(`전체 ${pages}페이지 모아서 보기${pages > 1 ? ' (추천)' : ''}`);
      mk('', () => openAll(g, pick(), 'desc'), 'q', 'desc');
      mk('', () => openAll(g, pick(), 'asc'), 'q', 'asc');
      refresh();
      p.appendChild(box);
    });
    p.insertAdjacentHTML(
      'beforeend',
      '<div class="hint">· 현재 페이지 정렬은 지금 보이는 페이지(20건)만 정렬합니다. 분기별처럼 페이지가 많으면 \'전체 모아서 보기\'를 쓰세요.<br>· 현재 페이지 정렬은 공제여부 변경 내용을 유지합니다.<br>· 전체 보기는 페이지를 차례로 넘겨 모은 뒤 원래 페이지로 돌아옵니다. 변경 내용은 먼저 저장하세요.<br>· 전체 보기에서 행을 클릭하면 해당 페이지로 이동해 그 행을 선택합니다.<br>· 헤더의 ⇅ 아이콘으로도 현재 페이지 정렬이 됩니다.</div>'
    );
  }

  async function openAll(g, col, dir) {
    root.querySelector('.panel').classList.remove('open');
    let rows;
    try {
      rows = await collectAll(g);
    } catch (e) {
      console.error(TAG, e);
      return toast('수집 실패: ' + e.message, true);
    }
    if (!rows) return;
    hideToast();
    showModal(g, rows, col, dir);
  }

  function showModal(g, rows, col, dir) {
    root.querySelector('.ov')?.remove();
    const cols = g.cols.filter((c) => c.visible);
    const ov = document.createElement('div');
    ov.className = 'ov';
    ov.innerHTML = `
      <div class="modal">
        <div class="mh"><b></b>
          <select class="sc"></select>
          <button class="b dir"></button>
          <button class="b csv">CSV 저장</button>
          <button class="b x">닫기</button>
        </div>
        <div class="sum"></div>
        <div class="tw"><table><thead></thead><tbody></tbody></table></div>
      </div>`;
    ov.querySelector('.mh b').textContent = `전체 ${rows.length}건`;
    root.appendChild(ov);
    const sc = ov.querySelector('.sc');
    const scols = sortableCols(g);
    const sortIds = new Set(scols.map((c) => c.id));
    scols.forEach((c) => {
      const o = document.createElement('option');
      o.value = c.id;
      o.textContent = c.label || c.id;
      sc.appendChild(o);
    });
    let state = { col: col.id, dir };
    const sortedRows = () => {
      const sign = state.dir === 'desc' ? -1 : 1;
      return rows.map((r, i) => [r, i]).sort((a, b) => cmpVals(a[0][state.col], b[0][state.col], sign) || a[1] - b[1]).map((x) => x[0]);
    };

    const numericCols = cols.filter((c) => rows.some((r) => typeof r[c.id] === 'number'));
    ov.querySelector('.sum').textContent = numericCols
      .map((c) => `${c.label || c.id} 합계 ${rows.reduce((a, r) => a + (num(r[c.id]) || 0), 0).toLocaleString('ko-KR')}`)
      .join('  ·  ');

    const draw = () => {
      sc.value = state.col;
      const sc0 = cols.find((c) => c.id === state.col) || col;
      ov.querySelector('.dir').textContent = dirText(sc0, state.dir, rows.some((r) => typeof r[state.col] === 'number'));
      const thead = ov.querySelector('thead');
      thead.innerHTML = '';
      const htr = document.createElement('tr');
      [{ id: '__page', label: '페이지' }, ...cols].forEach((c) => {
        const th = document.createElement('th');
        th.textContent = (c.label || c.id) + (c.id === state.col ? (state.dir === 'desc' ? ' ▼' : ' ▲') : '');
        if (sortIds.has(c.id)) {
          th.style.color = '#1a5fb4';
          th.onclick = () => {
            state = c.id === state.col ? { col: c.id, dir: state.dir === 'desc' ? 'asc' : 'desc' } : { col: c.id, dir: 'desc' };
            draw();
          };
        } else {
          th.style.cursor = 'default';
        }
        htr.appendChild(th);
      });
      thead.appendChild(htr);

      const tbody = ov.querySelector('tbody');
      tbody.innerHTML = '';
      const frag = document.createDocumentFragment();
      sortedRows().forEach((r) => {
        const tr = document.createElement('tr');
        [{ id: '__page' }, ...cols].forEach((c) => {
          const td = document.createElement('td');
          const v = r[c.id];
          td.textContent = fmt(v);
          if (typeof v === 'number') td.className = 'n';
          tr.appendChild(td);
        });
        tr.title = `${r.__page}페이지 ${r.__row + 1}번째 행으로 이동`;
        tr.onclick = () => jumpTo(g, r);
        frag.appendChild(tr);
      });
      tbody.appendChild(frag);
    };

    sc.onchange = () => { state = { col: sc.value, dir: 'desc' }; draw(); };
    ov.querySelector('.dir').onclick = () => { state.dir = state.dir === 'desc' ? 'asc' : 'desc'; draw(); };
    ov.querySelector('.x').onclick = () => ov.remove();
    ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
    ov.querySelector('.csv').onclick = () => {
      const esc = (v) => `"${String(v ?? '').trim().replace(/"/g, '""')}"`;
      const lines = [['페이지', ...cols.map((c) => c.label || c.id)].map(esc).join(',')];
      sortedRows().forEach((r) => lines.push([r.__page, ...cols.map((c) => r[c.id])].map(esc).join(',')));
      const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `hometax_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    };
    draw();
  }

  async function jumpTo(g, r) {
    root.querySelector('.ov')?.remove();
    if (busy) return;
    busy = true;
    try {
      const pg = findPageList(g.el);
      if (pg) await goPage(pg, g.dl, r.__page);
      g.dl.clearSortFilter?.();
      markHeader(g, {}, 'reset');
      const focusCol = g.cols.find((c) => c.visible)?.id;
      g.comp.setFocusedCell?.(r.__row, focusCol);
      const tr = g.el.querySelector(`[id^="${g.id}_cell_${r.__row}_"]`)?.closest('tr');
      if (tr) {
        tr.scrollIntoView({ block: 'center' });
        const cells = [...tr.cells];
        cells.forEach((td) => { td.style.transition = 'background .3s'; td.style.background = '#fff3a0'; });
        setTimeout(() => cells.forEach((td) => (td.style.background = '')), 2500);
      }
      toast(`${r.__page}페이지 ${r.__row + 1}번째 행`);
    } catch (e) {
      toast('이동 실패: ' + e.message, true);
    } finally {
      busy = false;
    }
  }

  let toastTimer;
  function toast(msg, err, sticky, ms) {
    ensureUI();
    const t = root.querySelector('.toast');
    t.textContent = msg;
    t.className = 'toast' + (err ? ' err' : '');
    t.style.display = 'block';
    root.querySelector('.panel').classList.remove('open');
    clearTimeout(toastTimer);
    if (!sticky) toastTimer = setTimeout(hideToast, ms || (err ? 4000 : 2500));
  }
  function hideToast() {
    if (root) root.querySelector('.toast').style.display = 'none';
  }

  // ---------- 주기적 스캔 ----------
  function tick() {
    if (busy) return;
    try {
      const grids = findGrids();
      if (grids.length) ensureUI();
      grids.forEach((g) => { injectHeaderButtons(g); paintHeader(g); });
    } catch (e) {
      console.warn(TAG, e);
    }
  }
  setInterval(tick, 1500);
  tick();
  log('로드됨');
})();
