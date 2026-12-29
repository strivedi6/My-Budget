/* My Budget — unlock with Face ID (or Touch ID on a Mac).
 * Uses a passkey kept by iOS on this device: the app asks iOS to confirm it is you (Face ID), and iOS answers yes or no.
 * It only unlocks a device that is already signed in with your 6-digit code, exactly like typing the code on the lock
 * screen; the code still works, and signing in on a new device always needs the code.
 * Stored on this device only: localStorage "mb_faceid" = { id: passkey id, user: 1 | 2 }. Nothing goes to the database.
 */
(function () {
  'use strict';
  const KEY = 'mb_faceid';
  const name = /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'Face ID' : 'Touch ID';
  const b64 = (buf) => btoa(String.fromCharCode.apply(null, new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64 = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
  const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } };
  const write = (v) => { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch (e) { } };

  const F = App.faceId = {
    name,
    icon: (s) => '<svg width="' + (s || 22) + '" height="' + (s || 22) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M3 8V6a3 3 0 0 1 3-3h2M16 3h2a3 3 0 0 1 3 3v2M21 16v2a3 3 0 0 1-3 3h-2M8 21H6a3 3 0 0 1-3-3v-2"/><path d="M8.5 9v1.2M15.5 9v1.2M12 9v4.2h-1"/><path d="M9 16.2c1.7 1.2 4.3 1.2 6 0"/></svg>',
    // Can this browser do it? (A Home Screen app on iOS 16 or later can.)
    supported: async () => {
      try { return !!(window.PublicKeyCredential && PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); }
      catch (e) { return false; }
    },
    on: () => { const v = read(); return !!(v && v.id && Number(v.user) === Number(Store.user || 1) && Store.pinHash); },
    // Turn on: iOS makes a passkey for this app and asks for Face ID once. Call it straight from a tap.
    enable: async () => {
      const cred = await navigator.credentials.create({ publicKey: {
        challenge: rand(32), rp: { name: 'My Budget' },
        user: { id: rand(16), name: 'my-budget-' + (App.myFirst() || 'user').toLowerCase(), displayName: 'My Budget · ' + (App.myFirst() || '') },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
        timeout: 60000, attestation: 'none'
      } });
      write({ id: b64(cred.rawId), user: Number(Store.user || 1) });
      return true;
    },
    disable: () => write(null),
    // Ask iOS for Face ID. Resolves true only when it confirms it is you.
    verify: async () => {
      const v = read(); if (!v) return false;
      try {
        const a = await navigator.credentials.get({ publicKey: { challenge: rand(32), allowCredentials: [{ type: 'public-key', id: unb64(v.id), transports: ['internal'] }], userVerification: 'required', timeout: 60000 } });
        return !!(a && a.response && a.response.authenticatorData && (new Uint8Array(a.response.authenticatorData)[32] & 4));   // flag: user verified
      } catch (e) { return false; }
    }
  };

  // Signing out of the device also turns Face ID off here.
  const so = Store.signOut.bind(Store);
  Store.signOut = function () { write(null); return so.apply(null, arguments); };

  /* Settings › Security & lock: one row to turn it on or off. */
  const sec = App.settingsPages && App.settingsPages.security;
  if (sec) {
    const r0 = sec.render, m0 = sec.mount;
    sec.render = function () {
      const html = r0.apply(this, arguments);
      const row = '<div class="menu" id="fid-menu" style="margin-bottom:14px" hidden><button class="li" id="fid"><span class="cat-ic sm" style="--c:var(--green)">' + F.icon(17) + '</span><span class="main-t"><div class="t1">Unlock with ' + name + '</div><div class="t2" id="fid-sub" style="white-space:normal">' +
        (F.on() ? 'On for this device. Your code still works.' : 'Instead of typing your code on this device.') + '</div></span><input type="checkbox" class="toggle" tabindex="-1" aria-hidden="true" style="pointer-events:none"' + (F.on() ? ' checked' : '') + '></button></div>';
      return html.replace('<div class="menu">', row + '<div class="menu">');
    };
    sec.mount = function (v) {
      m0.apply(this, arguments);
      const menu = v.querySelector('#fid-menu'), btn = v.querySelector('#fid');
      F.supported().then((ok) => { if (ok && Store.pinHash) menu.hidden = false; });
      if (btn) btn.onclick = () => {
        if (F.on()) { F.disable(); App.toast(name + ' off'); App.renderView(); return; }
        // Called directly inside the tap: iOS only shows the Face ID sheet for a tap.
        F.enable().then(() => { App.toast(name + ' on: use it next time the app locks'); App.haptic && App.haptic(); App.renderView(); })
          .catch((e) => App.toast(e && e.name === 'NotAllowedError' ? 'Cancelled' : 'Couldn’t turn on ' + name));
      };
    };
  }
})();
