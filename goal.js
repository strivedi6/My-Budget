/* My Budget — savings goal.
 * One goal for the household, e.g. AED 100,000 between Jan and Dec 2027, stored as JSON in Settings key "goal":
 *   { name, target, from: 'YYYY-MM', to: 'YYYY-MM', split: 'share' | 'custom', custom: { 1: amount, 2: amount },
 *     caps: { categoryId: monthly limit } }
 * What a month saved is income minus spending, as on Summary (Calc.calcMonth → savings). Each person's part is their
 * income (plus their income share of extra income) minus what they are responsible for (shared costs split by income).
 * Caps hold the flexible categories down: while the goal runs, smart budgets never set those above the cap (smart.js).
 */
(function () {
  'use strict';
  const { h, fmt } = App;
  const goal = () => { try { const g = JSON.parse(App.S().goal || 'null'); return g && Number(g.target) > 0 ? g : null; } catch (e) { return null; } };
  App.goal = goal;
  const months = (g) => { const out = []; let k = g.from; while (k <= g.to && out.length < 60) { out.push(k); k = Calc.addMonths(k, 1); } return out; };
  const perMonth = (g) => Number(g.target) / Math.max(1, months(g).length);
  // Each person's monthly target: by income share (like shared costs) or amounts you set.
  App.goalSplit = (g) => {
    const m = perMonth(g);
    if (g.split === 'custom' && g.custom) return { 1: Number(g.custom[1]) || 0, 2: Number(g.custom[2]) || 0 };
    const [s1, s2] = Calc.share(Store.state);
    return { 1: Math.round(m * s1), 2: Math.round(m - Math.round(m * s1)) };
  };
  // What one month saved, in total and per person.
  function savedIn(mk) {
    const m = App.calc(mk);
    const ex1 = m.extraIncome * m.sh1, ex2 = m.extraIncome - ex1;
    return { total: m.savings, 1: m.sal1 + ex1 - m.p1_total, 2: m.sal2 + ex2 - m.p2_total, m };
  }
  function progress(g) {
    const cur = Calc.currentMk(), ms = months(g), done = ms.filter((k) => k < cur), live = ms.indexOf(cur) >= 0 ? cur : '';
    const per = perMonth(g), split = App.goalSplit(g);
    let saved = 0; const by = { 1: 0, 2: 0 };
    done.forEach((k) => { const s = savedIn(k); saved += s.total; by[1] += s[1]; by[2] += s[2]; });
    const now = live ? savedIn(live) : null;   // this month so far, with planned and budgeted costs still to come
    const expected = per * done.length;
    return { ms, done, live, per, split, saved, by, now, expected, started: cur >= g.from, ended: cur > g.to, left: Math.max(0, Number(g.target) - saved) };
  }
  App.goalProgress = () => { const g = goal(); return g ? progress(g) : null; };
  // Smart budgets: never above the goal's cap for a category, in a month the goal covers.
  App.goalCaps = (mk) => { const g = goal(); return g && mk >= g.from && mk <= g.to ? g.caps || {} : {}; };

  /* ---------- Summary card ---------- */
  App.goalCard = () => {
    const g = goal(); if (!g) return '';
    const p = progress(g), T = Number(g.target), pct = Math.max(0, Math.min(100, p.saved / T * 100));
    const n1 = App.first1(), n2 = App.first2();
    let line;
    if (!p.started) line = 'Starts ' + h(Calc.monthLabel(g.from)) + ' · ' + App.cur + ' ' + fmt(p.per) + ' a month';
    else { const diff = p.saved - p.expected; line = diff >= 0 ? '<span class="pos">' + App.cur + ' ' + fmt(diff) + ' ahead of plan</span>' : '<span class="neg">' + App.cur + ' ' + fmt(-diff) + ' behind plan</span>'; }
    const thisMonth = p.now ? '<div class="goal-month"><span>This month</span><b class="num ' + (p.now.total >= p.per ? 'pos' : 'warn') + '">' + fmt(p.now.total) + '</b><span class="muted">of ' + fmt(p.per) + ' · if the rest of the month goes to budget</span></div>' : '';
    const person = (k, name) => '<div class="goal-p"><span class="dot" style="background:var(--p' + k + ')"></span><span class="main-t"><div class="t1">' + h(name) + '</div><div class="t2">' + App.cur + ' ' + fmt(p.split[k]) + ' a month' + (p.done.length ? ' · saved ' + fmt(p.by[k]) : '') + '</div></span>' +
      (p.done.length ? '<span class="num ' + (p.by[k] >= p.split[k] * p.done.length ? 'pos' : 'neg') + '">' + (p.by[k] >= p.split[k] * p.done.length ? 'On track' : 'Behind') + '</span>' : '') + '</div>';
    return '<section class="card c12 goal-card"><a class="card-h" href="#/settings/goal" style="color:inherit;text-decoration:none"><h3>' + h(g.name || 'Savings goal') + '</h3><span class="link">Details</span></a>' +
      '<div class="goal-top"><div><div class="goal-big num">' + App.cur + ' ' + fmt(Math.max(0, p.saved)) + '</div><div class="muted">saved of ' + App.cur + ' ' + fmt(T) + ' · by ' + h(Calc.monthLabel(g.to)) + '</div></div><div class="goal-pct num">' + Math.round(pct) + '%</div></div>' +
      '<div class="goal-bar"><i style="width:' + pct + '%"></i>' + (p.started ? '<b style="left:' + Math.min(100, p.expected / T * 100) + '%" title="Where you should be by now"></b>' : '') + '</div>' +
      '<p class="card-q" style="margin:8px 0 4px">' + line + '</p>' + thisMonth +
      '<div class="goal-people">' + person(1, n1) + person(2, n2) + '</div></section>';
  };

  /* ---------- Settings › Savings goal ---------- */
  const PLAN_CAPS = { 'Shopping': 700, 'Entertainment': 300, 'Food & Drinks': 550, 'Coffee Shop': 250, 'Miscellaneous': 500, 'Subscriptions': 250 };
  const save = (g) => Store.commit({ op: 'put', t: 'settings', row: { key: 'goal', value: g ? JSON.stringify(g) : '' } });
  App.settingsPages.goal = {
    render() {
      const g = goal() || { name: 'Savings goal ' + (Number(Calc.currentMk().slice(0, 4)) + 1), target: 100000, from: (Number(Calc.currentMk().slice(0, 4)) + 1) + '-01', to: (Number(Calc.currentMk().slice(0, 4)) + 1) + '-12', split: 'share', caps: {} };
      if (!goal()) Store.state.categories.forEach((c) => { if (PLAN_CAPS[c.name]) g.caps[c.id] = PLAN_CAPS[c.name]; });
      const isNew = !goal(), p = progress(g), split = App.goalSplit(g), [s1, s2] = Calc.share(Store.state);
      const cats = Store.state.categories.slice().sort((a, b) => (PLAN_CAPS[b.name] ? 1 : 0) - (PLAN_CAPS[a.name] ? 1 : 0) || a.name.localeCompare(b.name));
      const rows = p.ms.map((k) => {
        const done = k < Calc.currentMk(), live = k === Calc.currentMk(), s = done || live ? savedIn(k).total : null;
        return '<tr><td>' + h(Calc.monthShort(k)) + '</td><td class="r num">' + fmt(p.per) + '</td><td class="r num ' + (s === null ? 'muted' : s >= p.per ? 'pos' : 'neg') + '">' + (s === null ? '—' : fmt(s) + (live ? ' *' : '')) + '</td></tr>';
      }).join('');
      return '<p class="muted" style="margin:0 4px 6px;font-size:14px;max-width:640px">Save a set amount together by a date. What a month saved is your income minus your spending, so every spend counts. Transfers to your savings accounts don’t count as spending.</p>' +
        '<div class="settings-grid"><div>' +
        '<div class="section-title">Goal</div><section class="card">' +
          '<label class="field"><span>Name</span><input class="input" id="g-name" value="' + h(g.name || '') + '"></label>' +
          '<div class="two"><label class="field"><span>Target (' + h(App.cur) + ')</span><input class="input" id="g-target" inputmode="decimal" value="' + h(g.target) + '"></label>' +
          '<label class="field"><span>Per month</span><input class="input" disabled value="' + fmt(p.per) + '"></label></div>' +
          '<div class="two"><label class="field"><span>From</span><input class="input" type="month" id="g-from" value="' + h(g.from) + '"></label><label class="field"><span>To</span><input class="input" type="month" id="g-to" value="' + h(g.to) + '"></label></div>' +
          '<div class="field"><span>Who saves what each month</span><div class="seg full" id="g-split"><button data-s="share" class="' + (g.split !== 'custom' ? 'on' : '') + '">By income (' + Math.round(s1 * 100) + ' / ' + Math.round(s2 * 100) + ')</button><button data-s="custom" class="' + (g.split === 'custom' ? 'on' : '') + '">Set amounts</button></div></div>' +
          '<div class="two"><label class="field"><span>' + h(App.first1()) + '</span><input class="input" id="g-c1" inputmode="decimal" value="' + Math.round(split[1]) + '"' + (g.split !== 'custom' ? ' disabled' : '') + '></label>' +
          '<label class="field"><span>' + h(App.first2()) + '</span><input class="input" id="g-c2" inputmode="decimal" value="' + Math.round(split[2]) + '"' + (g.split !== 'custom' ? ' disabled' : '') + '></label></div>' +
          '<p class="muted" style="font-size:13px;margin:-4px 0 14px">By income uses the same share as shared costs (Settings › Profile & Income).</p>' +
          '<button class="btn primary block" id="g-save">' + (isNew ? 'Start this goal' : 'Save') + '</button>' +
        '</section>' +
        (isNew ? '' : '<div class="section-title">Month by month</div><section class="card"><table class="tbl"><thead><tr><th>Month</th><th class="r">Aim</th><th class="r">Saved</th></tr></thead><tbody>' + rows + '</tbody></table><p class="muted" style="font-size:12px;margin:8px 0 0">* This month so far, counting what is still planned or budgeted.</p></section>') +
        '</div><div>' +
        '<div class="section-title">Spending limits while the goal runs</div><section class="card">' +
          '<p class="muted" style="font-size:13px;margin:0 0 10px">Smart budgets won’t go above these. Leave a box empty for no limit.</p>' +
          cats.map((c) => '<div class="li"><span class="cat-ic sm">' + catIcon(c.icon, 15) + '</span><span class="main-t"><div class="t1">' + h(c.name) + '</div></span><input class="input sm g-cap" data-c="' + h(c.id) + '" inputmode="decimal" placeholder="No limit" value="' + h((g.caps || {})[c.id] || '') + '" style="max-width:120px;text-align:right"></div>').join('') +
        '</section>' +
        (isNew ? '' : '<div class="menu" style="margin-top:22px"><button class="li danger" id="g-del"><span class="cat-ic sm" style="--c:var(--red)">' + icon('trash', 16) + '</span><span class="main-t"><div class="t1">Remove goal</div></span></button></div>') +
        '</div></div>';
    },
    mount(v) {
      const $ = (q) => v.querySelector(q);
      v.querySelectorAll('#g-split [data-s]').forEach((b) => (b.onclick = () => {
        v.querySelectorAll('#g-split button').forEach((x) => x.classList.toggle('on', x === b));
        $('#g-c1').disabled = $('#g-c2').disabled = b.dataset.s !== 'custom';
      }));
      $('#g-save').onclick = () => {
        const target = Calc.num($('#g-target').value), from = $('#g-from').value, to = $('#g-to').value;
        if (!(target > 0)) return App.toast('Enter a target');
        if (!from || !to || to < from) return App.toast('Check the dates');
        const caps = {}; v.querySelectorAll('.g-cap').forEach((i) => { const n = Calc.num(i.value); if (n > 0) caps[i.dataset.c] = n; });
        const split = v.querySelector('#g-split .on').dataset.s;
        const g = { name: $('#g-name').value.trim() || 'Savings goal', target, from, to, split, caps };
        if (split === 'custom') g.custom = { 1: Calc.num($('#g-c1').value), 2: Calc.num($('#g-c2').value) };
        save(g); App.smartAuto && App.smartAuto(); App.toast('Goal saved'); App.renderView();
      };
      const del = $('#g-del');
      if (del) del.onclick = async () => { if (await App.confirm({ title: 'Remove this goal?', message: 'Your spends and budgets stay as they are.', ok: 'Remove', danger: true })) { save(null); location.hash = '#/settings'; } };
    }
  };
})();
