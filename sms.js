/* My Budget — spends from bank SMS.
 * Apps can't read text messages, so an iPhone Shortcut does it: a Message automation hands each bank SMS to the
 * "My Budget SMS" Shortcut, which sends it to the database with your personal key (no sign-in on the phone).
 * The server reads it (Code.gs › smsParse_), drops one-time codes, promotions and declined attempts, and either adds
 * the spend or puts it in Review here. Your category choices are remembered per shop (Settings key "merchantRules").
 * Your key: made, reset and removed here (Code.gs › smsLink / smsUnlink); each person has their own, so a spend
 * lands under whoever's phone received the message. */
(function () {
  'use strict';
  const { h, fmt2 } = App;
  const CFG = window.APP_CONFIG || {};
  const SHORTCUT_URL = 'https://strivedi6.github.io/My-Budget/shortcut/my-budget-sms-unsigned.shortcut';
  const SC_CMD = 'cd /tmp && curl -fsSL -o mybudget.wflow ' + SHORTCUT_URL + ' && shortcuts sign -m anyone -i mybudget.wflow -o "My Budget SMS.shortcut" && open "My Budget SMS.shortcut"';
  let link = null, linking = false, linkErr = '';   // {key, seenAt, lastResult} from the server, for whoever is signed in

  /* ---------- learning categories per shop (same key as the server's smsMerchantKey_) ---------- */
  App.merchantKey = (name) => String(name || '').toUpperCase().replace(/[^A-Z0-9& ]+/g, ' ')
    .replace(/\b(DUBAI|ABU DHABI|SHARJAH|AJMAN|AL AIN|UAE|AE|ARE|LLC|L L C|FZE|FZCO|FZ|DMCC|TRADING|CO|COMPANY|BR|BRANCH|STORE|THE|ONLINE|APPLE PAY|COM)\b/g, ' ')
    .replace(/\b\d+\b/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 2).join(' ');
  const rules = () => { try { return JSON.parse(App.S().merchantRules || '{}') || {}; } catch (e) { return {}; } };
  // Called when you save a spend with a category you picked: the next SMS from that shop uses it.
  App.learnRule = (merchant, catId) => {
    const k = App.merchantKey(merchant); if (!k || !catId || k === 'UNTITLED') return;
    const r = rules(); if (r[k] === catId) return;
    r[k] = catId;
    const keys = Object.keys(r); if (keys.length > 500) delete r[keys[0]];
    Store.commit({ op: 'put', t: 'settings', row: { key: 'merchantRules', value: JSON.stringify(r) } });
  };

  const items = () => (Store.state.sms || []).slice().sort((a, b) => (a.received < b.received ? 1 : -1));
  App.smsReviewCount = () => items().length;
  App.smsBadge = () => { const n = App.smsReviewCount(); return n ? '<span class="badge-pill">' + n + ' to review</span>' : ''; };
  const ago = (iso) => {
    const t = Date.parse(iso); if (!t) return '';
    const m = Math.round((Date.now() - t) / 60000);
    return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : App.dateLabel(new Date(t).toISOString().slice(0, 10), { day: 'numeric', month: 'short' });
  };
  const bankLine = (x) => [x.bank, x.last4 ? '••' + x.last4 : '', x.date ? App.dateLabel(x.date, { day: 'numeric', month: 'short' }) : ''].filter(Boolean).join(' · ');
  // Copy that works in an iPhone Home Screen app: the old-style copy runs first, inside the tap itself
  // (iOS refuses a copy that happens after waiting), then the modern one; if both fail, show the text to copy by hand.
  const copy = (v, label) => {
    let ok = false;
    try {
      const t = document.createElement('textarea');
      t.value = v; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
      document.body.appendChild(t); t.focus(); t.select(); t.setSelectionRange(0, v.length);
      ok = document.execCommand('copy'); t.remove();
    } catch (e) { }
    const done = () => { App.toast((label || 'Copied') + ' ✓'); App.haptic && App.haptic(); };
    if (ok) return done();
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(done, () => showToCopy(v));
    else showToCopy(v);
  };
  function showToCopy(v) {
    App.sheet({ title: 'Copy this', body: '<p class="muted" style="margin:0 0 10px;font-size:14px">Touch and hold the text, then tap Copy.</p><textarea class="input mono" readonly rows="4" style="height:auto;padding:12px;border-radius:14px;width:100%;user-select:text;-webkit-user-select:text">' + h(v) + '</textarea>',
      onMount(el) { const t = el.querySelector('textarea'); t.onfocus = () => t.setSelectionRange(0, v.length); } });
  }
  const resolve = (x, status, extraOps) => Store.commit((extraOps || []).concat([{ op: 'put', t: 'sms', row: { id: x.id, status, preview: '' } }]));

  /* ---------- Summary card ---------- */
  App.smsReviewCard = () => {
    const list = items(); if (!list.length) return '';
    return '<section class="card c4"><div class="card-h"><h3>From your bank SMS</h3><a class="link" href="#/settings/sms">Review</a></div>' +
      '<p class="card-q">' + list.length + (list.length === 1 ? ' message needs' : ' messages need') + ' a quick check</p><div class="list">' +
      list.slice(0, 3).map(rowHtml).join('') + '</div></section>';
  };
  function rowHtml(x) {
    const c = App.cat(x.catId), money = x.status === 'money';
    return '<button class="li sms-row" data-sms-open="' + h(x.id) + '"><span class="cat-ic sm"' + (money ? ' style="--c:var(--green)"' : '') + '>' + (money ? icon('arrowDown', 15) : catIcon(c ? c.icon : 'receipt', 15)) + '</span>' +
      '<span class="main-t"><div class="t1">' + h(money ? (x.merchant || 'Money in') : (x.merchant || 'Unknown shop')) + '</div><div class="t2">' + h(bankLine(x)) + '</div>' + (x.why && !/^(Check and add|Money in)$/.test(x.why) ? '<div class="t2 warn sms-why">' + h(x.why) + '</div>' : '') + '</span>' +
      '<span class="amt num' + (money ? ' pos' : '') + '">' + (money ? '+' : '−') + (x.currency && x.currency !== 'AED' ? h(x.currency) + ' ' : '') + fmt2(x.amount || 0) + '</span></button>';
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sms-open]'); if (!b) return;
    e.preventDefault(); const x = items().find((i) => i.id === b.dataset.smsOpen); if (x) reviewSheet(x);
  });

  /* ---------- Review one message ---------- */
  function reviewSheet(x) {
    const money = x.status === 'money', mk = (x.date || Calc.todayIso()).slice(0, 7), who = Number(x.user) === 2 ? 2 : 1;
    const body = '<div class="sms-bubble">' + h(x.preview || '(text not kept)') + '</div>' +
      '<div class="sms-meta">' + h(bankLine(x)) + ' · ' + h(App.payer(who)) + '’s phone</div>' +
      (x.why && !/^(Check and add|Money in)$/.test(x.why) ? '<p class="sms-note">' + icon('info', 15) + h(x.why) + '</p>' : '') +
      (money ? '<div class="sms-acts">' +
        '<button class="btn primary block" data-salary>Salary for ' + h(Calc.monthShort(mk)) + ' (' + h(App.payer(who)) + ')</button>' +
        '<button class="btn block" data-extra>Extra income for ' + h(Calc.monthShort(mk)) + '</button>' +
        '<button class="btn ghost block" data-ign>Not income (transfer, refund, loan)</button></div>'
        : '<div class="sms-acts"><button class="btn primary block" data-add>Check and add spend</button><button class="btn ghost block" data-ign>Not a spend, ignore</button></div>');
    App.sheet({
      title: money ? 'Money in' : 'Bank SMS', body,
      onMount(el, api) {
        const $ = (q) => el.querySelector(q);
        $('[data-ign]').onclick = () => { api.close(); resolve(x, 'dismissed'); App.toast('Ignored'); };
        if (money) {
          const month = () => JSON.parse(JSON.stringify(Store.state.months[mk] || { income1: '', income2: '', extra: [], budgets: {}, accruals: {} }));
          $('[data-salary]').onclick = () => { const m = month(); m['income' + who] = Number(x.amount); api.close(); resolve(x, 'added', [{ op: 'put', t: 'months', row: Object.assign({ month: mk }, m) }]); App.toast('Salary set for ' + Calc.monthShort(mk)); };
          $('[data-extra]').onclick = () => { const m = month(); m.extra = (m.extra || []).concat([{ desc: x.merchant || 'From ' + (x.bank || 'bank') + ' SMS', amount: Number(x.amount) }]); api.close(); resolve(x, 'added', [{ op: 'put', t: 'months', row: Object.assign({ month: mk }, m) }]); App.toast('Added to ' + Calc.monthShort(mk) + ' income'); };
        } else {
          $('[data-add]').onclick = () => {
            api.close();
            const draft = { id: 'sm' + mk.slice(2, 4) + mk.slice(5, 7) + App.uid(), date: x.date || Calc.todayIso(), catId: x.catId || '', merchant: x.merchant || '', paidBy: who, amount: x.currency === 'AED' || !x.currency ? Number(x.amount) || '' : '' };
            setTimeout(() => App.spendSheet(draft, { draft: true, onSaved: (row) => { resolve(x, 'added', [{ op: 'put', t: 'spends', row }]); App.learnRule(row.merchant, row.catId); } }), 320);
            if (x.currency && x.currency !== 'AED') setTimeout(() => App.toast('Paid in ' + x.currency + ' ' + fmt2(x.amount) + ': enter what it cost in AED'), 700);
          };
        }
      }
    });
  }

  /* ---------- Settings › Bank SMS ---------- */
  const step = (n, html) => '<li><span class="sn num">' + n + '</span><div>' + html + '</div></li>';
  const k = (t) => '<b class="kw">' + t + '</b>', v = (t) => '<span class="vtok">' + t + '</span>';
  const copyRow = (ic, tone, label, val) => '<div class="li"><span class="cat-ic sm" style="--c:var(' + tone + ')">' + icon(ic, 16) + '</span><span class="main-t"><div class="t1">' + label + '</div><div class="t2 mono sel">' + h(val) + '</div></span><button class="btn xs" data-copy="' + h(val) + '">Copy</button></div>';

  App.settingsPages.sms = {
    render() {
      // Ask the database for the status every time this page is opened (and at most every 10 seconds while it is open).
      if (!linking && Store.token && Store.configured() && (!link || Date.now() - (link._at || 0) > 10000)) {
        linking = true; linkErr = '';
        Store.api('smsLink', {}).then((r) => { r._at = Date.now(); const changed = !link || link.seenAt !== r.seenAt || link.key !== r.key; link = r; if (!changed) linking = 'quiet'; })
          .catch((e) => { linkErr = e.message || 'Could not reach the database'; })
          .finally(() => { const quiet = linking === 'quiet'; linking = false; if (!quiet && App.ui.sub === 'sms' && !App._sheets.length) App.renderView(); });
      }
      const s = App.S(), list = items(), st = Store.state.smsStats || {}, mode = s.smsMode === 'auto' ? 'auto' : 'review';
      const working = link && link.seenAt;
      const me = App.myFirst(), other = App.me() === 2 ? App.first1() : App.first2();
      const review = '<div class="section-title">To review <span>' + (list.length || '') + '</span></div>' +
        (list.length ? '<section class="card"><div class="list">' + list.map(rowHtml).join('') + '</div></section>'
          : '<section class="card"><div class="empty">' + icon('check', 34) + 'Nothing to check. Messages the app can’t read with confidence wait here.</div></section>');
      const status = '<div class="section-title">Status</div><div class="menu">' +
        '<div class="li"><span class="cat-ic sm" style="--c:var(' + (working ? '--green' : '--orange') + ')">' + icon(working ? 'check' : 'clock', 16) + '</span><span class="main-t"><div class="t1">' + (linkErr ? 'Can’t check right now' : working ? 'Working on ' + h(me) + '’s iPhone' : link ? 'Not set up yet' : 'Checking…') + '</div>' +
          '<div class="t2">' + h(linkErr || (working ? 'Last message ' + ago(link.seenAt) + (link.lastResult ? ' · ' + link.lastResult : '') : 'Follow the steps, then run the Shortcut once')) + '</div></span><button class="btn xs" data-sms-check>Check again</button></div>' +
        '<div class="li"><span class="cat-ic sm" style="--c:var(--blue)">' + icon('layers', 16) + '</span><span class="main-t"><div class="t1">Both of you</div><div class="t2">' + (st.added || 0) + ' added · ' + (st.ignored || 0) + ' ignored (codes, offers, declined) · last 90 days</div></span></div></div>' +
        '<div class="section-title">New messages</div><div class="menu"><div class="li" style="flex-wrap:wrap;gap:10px"><span class="main-t" style="min-width:180px"><div class="t1">How spends are added</div><div class="t2" style="white-space:normal">' +
          (mode === 'auto' ? 'Added straight away when the amount, shop, card and category are all clear. Anything else waits in Review.' : 'Every message waits in Review for one tap. Switch once you’ve seen a few read correctly.') + '</div></span>' +
          '<div class="seg" id="sms-mode"><button data-m="review" class="' + (mode === 'review' ? 'on' : '') + '">Review each</button><button data-m="auto" class="' + (mode === 'auto' ? 'on' : '') + '">Add when sure</button></div></div>' +
        '<label class="li" style="flex-wrap:wrap;gap:10px"><span class="main-t" style="min-width:180px"><div class="t1">Your own accounts</div><div class="t2" style="white-space:normal">Last 4 digits of both your accounts and cards. A transfer between two of these is skipped.</div></span>' +
          '<input class="input sm" id="sms-own" inputmode="numeric" placeholder="e.g. 2801, 6140" value="' + h(s.smsOwn || '') + '" style="max-width:220px"></label></div>' +
        '<p class="section-foot">One-time codes are dropped before anything is saved. Card and account numbers are cut to their last 4 digits. A message’s text is kept only while it waits in Review.</p>';
      const keyBlock = '<div class="section-title">You’ll paste these into the Shortcut</div><div class="menu">' +
        copyRow('cloud', '--teal', 'My Budget address', CFG.apiUrl || '') +
        copyRow('key', '--indigo', h(me) + '’s personal key', link ? link.key : linking ? '…' : '—') + '</div>' +
        '<p class="section-foot">This key is ' + h(me) + '’s: spends from it go under ' + h(me) + '. ' + h(other) + ' signs in on their own phone and gets their own key here. Keep it private; make a new one below if it ever gets out.</p>';
      const setup = '<div class="section-title">1 · Add the Shortcut (on your Mac)</div><div class="menu"><ol class="steps">' +
          step(1, 'Copy your ' + k('personal key') + ' above.') +
          step(2, 'Open ' + k('Terminal') + ' on your Mac (⌘ Space, type Terminal), paste this line and press Return:<div class="cmd mono sel">' + h(SC_CMD) + '</div><button class="btn xs" data-copy="' + h(SC_CMD) + '" style="margin-top:8px">Copy command</button>') +
          step(3, 'Shortcuts opens. Click ' + k('Add Shortcut') + ' and paste your key when it asks.') +
          step(4, 'It reaches your iPhone through iCloud within a minute. To test: copy one of your bank SMS, open Shortcuts on the iPhone and tap ' + k('My Budget SMS') + ' (with no message it sends what you copied). Choose ' + k('Always Allow') + ' when it asks to connect.') +
        '</ol></div>' +
        '<div class="section-title">2 · Run it for every bank SMS (on your iPhone)</div><div class="menu"><ol class="steps">' +
          step(1, 'Shortcuts › ' + k('Automation') + ' › ' + k('+') + ' › ' + k('Message') + '.') +
          step(2, 'Tap ' + k('Message Contains') + ' and type ' + v('AED') + '. Then tap ' + k('Sender') + ' and add your banks as they show in Messages: ' + v('EmiratesNBD') + ', ' + v('ADCBAlert') + ' and HSBC’s. Leave Sender empty to catch all.') +
          step(3, 'Choose ' + k('Run Immediately') + ' (turn ' + k('Notify When Run') + ' off if you like), tap ' + k('Next') + '.') +
          step(4, 'Pick ' + k('My Budget SMS') + '. The message goes to it as its input.') +
          step(5, 'Messages in another currency don’t contain “AED”: add a second automation with ' + v('USD') + ', or ' + v('Card') + ' if your bank always writes it.') +
        '</ol></div>' +
        '<div class="section-title">Or build the Shortcut by hand on your iPhone</div><div class="menu"><ol class="steps">' +
          step(1, 'Shortcuts › ' + k('+') + ', name it ' + k('My Budget SMS') + '. Tap ' + k('ⓘ') + ' › ' + k('If there’s no input') + ' › ' + v('Get Clipboard') + ' (handy for testing).') +
          step(2, 'Add ' + k('Get Contents of URL') + ' and paste the ' + k('My Budget address') + '. Tap ' + k('›') + ': Method ' + v('POST') + ', Request Body ' + v('JSON') + ', and add 4 Text fields:' +
            '<div class="kv-tbl"><span class="vtok">action</span><span>smsPush</span><span class="vtok">key</span><span>your personal key</span><span class="vtok">text</span><span>the ' + k('Shortcut Input') + ' variable</span><span class="vtok">receivedAt</span><span>' + k('Current Date') + ', Date Format ' + v('ISO 8601') + '</span></div>') +
          step(3, 'Then do part 2 above.') +
        '</ol></div>';
      const danger = '<div class="menu" style="margin-top:22px">' + btn('data-sms-reset', 'key', 'Make a new key', 'The old key stops working. Paste the new one into the Shortcut.') +
        (link ? btn('data-sms-unlink', 'trash', 'Disconnect ' + h(me) + '’s phone', 'Messages from this key are refused.', true) : '') + '</div>';
      return '<p class="muted" style="margin:0 4px 6px;font-size:14px;max-width:640px">Your bank texts you for every payment. A Shortcut on your iPhone passes each message to My Budget, which reads it and logs the spend. Nothing connects to your bank.</p>' +
        '<div class="settings-grid"><div>' + review + status + '</div><div>' + keyBlock + setup + danger + '</div></div>';
    },
    mount(v) {
      v.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => copy(b.dataset.copy)));
      const ck = v.querySelector('[data-sms-check]');
      if (ck) ck.onclick = async () => { ck.disabled = true; ck.textContent = 'Checking…'; if (link) link._at = 0; await Store.refresh(); App.renderView(); };
      v.querySelectorAll('#sms-mode [data-m]').forEach((b) => (b.onclick = () => { Store.commit({ op: 'put', t: 'settings', row: { key: 'smsMode', value: b.dataset.m } }); App.renderView(); }));
      const own = v.querySelector('#sms-own');
      own.onchange = () => {
        const val = (own.value.match(/\d{4}/g) || []).filter((x, i, a) => a.indexOf(x) === i).join(', ');
        own.value = val; Store.commit({ op: 'put', t: 'settings', row: { key: 'smsOwn', value: val } }); App.toast('Saved');
      };
      const rs = v.querySelector('[data-sms-reset]');
      rs.onclick = async () => {
        if (!(await App.confirm({ title: 'Make a new key?', message: 'The Shortcut stops working until you paste the new key into it.', ok: 'Make new key' }))) return;
        try { link = await Store.api('smsLink', { reset: true }); App.renderView(); App.toast('New key ready: copy it into the Shortcut'); } catch (e) { App.toast(e.message); }
      };
      const ul = v.querySelector('[data-sms-unlink]');
      if (ul) ul.onclick = async () => {
        if (!(await App.confirm({ title: 'Disconnect this phone?', message: 'Bank messages sent with this key will be refused. Spends already added stay.', ok: 'Disconnect', danger: true }))) return;
        try { await Store.api('smsUnlink', {}); link = null; location.hash = '#/settings'; App.toast('Disconnected. Open Bank SMS again to make a new key.'); } catch (e) { App.toast(e.message); }
      };
    }
  };
  function btn(attr, ic, label, sub, danger) {
    return '<button class="li' + (danger ? ' danger' : '') + '" ' + attr + '><span class="cat-ic sm" style="--c:var(' + (danger ? '--red' : '--orange') + ')">' + icon(ic, 16) + '</span><span class="main-t"><div class="t1">' + label + '</div><div class="t2" style="white-space:normal">' + sub + '</div></span></button>';
  }
})();
