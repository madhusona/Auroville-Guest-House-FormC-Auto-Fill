// inject.js - v2 (new Form III portal, Angular Material)
// Defines window.formIIIFill(data, photo) in the extension's isolated world.
// popup.js injects this file, then calls the function with the guest JSON.
// ------------------------------------------------------------------

(() => {
    // Always (re)define: an old copy left on the page from before an
    // extension update must not be used.

    // Old Form C keys -> new Form III keys, so old JSON still partly works.
    const ALIASES = {
        applicant_givenname: 'given_name',
        applicant_surname: 'surname',
        applicant_sex: 'gender',
        applicant_nationality: 'nationality',
        applicant_dob: 'dob',
        applicant_contactnoinindia: 'phnnuminind',
        applicant_mcontactnoinindia: 'phnnuminind',
        applicant_email: 'emailId',
        applicant_remark: 'remark',
        applicant_passpno: 'passnum',
        applicant_visano: 'visanum',
        applicant_visatype: 'visatype',
        applicant_visa_subtype_code: 'visasubtype',
        applicant_arrivedfromplace: 'arrivedFromPlace',
        applicant_doarrivalhotel: 'dateOfArrivalInHotel',
        applicant_timeoarrivalhotel: 'timeOfArrivalInHotel',
        applicant_purpovisit: 'purposeOfVisit',
        applicant_intnddurhotel: 'durationofstay',
        applicant_special_category: 'spl_category_code'
    };

    // Dropdowns, in the order they must be set (subtype loads after visa type).
    const SELECTS = ['gender', 'nationality', 'spl_category_code', 'visatype', 'visasubtype', 'purposeOfVisit'];

    // Calculated by the site - never touch.
    const SKIP = ['expectedCheckoutDate'];

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const norm = (s) => String(s).trim().toUpperCase().replace(/\s+/g, ' ');

    // Is the element on the step that is currently shown?
    function onVisibleStep(el) {
        const panel = el.closest('.mat-horizontal-stepper-content');
        return !panel || panel.getAttribute('aria-expanded') === 'true';
    }

    function fire(el, type) {
        el.dispatchEvent(new Event(type, { bubbles: true }));
    }

    function key(el, type) {
        el.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', keyCode: 13, bubbles: true }));
    }

    // Set a value the way typing would, so every Angular listener
    // (input, keyup, change, blur) sees it - e.g. the checkout-date
    // calculation and the time picker.
    function setText(el, value) {
        const wasReadonly = el.hasAttribute('readonly');
        if (wasReadonly) el.removeAttribute('readonly');
        el.focus();
        fire(el, 'focus');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        if (el instanceof HTMLInputElement) setter.call(el, value); else el.value = value;
        key(el, 'keydown');
        fire(el, 'input');
        key(el, 'keyup');
        fire(el, 'change');
        el.blur();
        fire(el, 'blur');
        if (wasReadonly) el.setAttribute('readonly', 'true');
    }

    // ---- Time picker (ngx-mat-timepicker) --------------------------------
    // The portal's time field only accepts a time chosen on its clock dialog
    // and confirmed with OK; a typed value / change event makes it crash.
    const TIME_KEY = 'timeOfArrivalInHotel';

    async function waitFor(selector, ms) {
        for (let t = 0; t < ms; t += 100) {
            const el = document.querySelector(selector);
            if (el) return el;
            await sleep(100);
        }
        return null;
    }

    // Click on the clock face at the angle for `value`, on the ring where
    // the face draws that number (inner/outer ring for 24h hours).
    function clickClock(face, value, unit) {
        const rect = face.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        let radius = rect.width * 0.4;
        // Use the matching number's own position when it is drawn on the face.
        const btn = Array.from(face.querySelectorAll('button, span'))
            .find((b) => b.children.length === 0 && b.textContent.trim() !== '' &&
                Number(b.textContent.trim()) % (unit === 'h' ? 24 : 60) === value);
        if (btn) {
            const r = btn.getBoundingClientRect();
            const bx = r.left + r.width / 2, by = r.top + r.height / 2;
            radius = Math.hypot(bx - cx, by - cy);
        } else if (unit === 'h' && (value === 0 || value > 12)) {
            radius = rect.width * 0.28;      // inner ring guess for 13-23, 00
        }
        const steps = unit === 'h' ? 12 : 60;
        const angle = ((value % steps) / steps) * 2 * Math.PI;
        const x = cx + radius * Math.sin(angle);
        const y = cy - radius * Math.cos(angle);
        const target = document.elementFromPoint(x, y) || face;
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y, view: window }));
    }

    // The clock zooms in when it opens; clicking during the zoom lands on the
    // wrong ring (9 becomes 21). Wait until its size stops changing.
    async function waitStable(sel) {
        let last = -1, same = 0;
        for (let t = 0; t < 3000; t += 80) {
            const el = document.querySelector(sel);
            if (el) {
                const w = Math.round(el.getBoundingClientRect().width);
                same = (w === last && w > 0) ? same + 1 : 0;
                last = w;
                if (same >= 3) { await sleep(150); return document.querySelector(sel); }
            }
            await sleep(80);
        }
        return document.querySelector(sel);
    }

    // Hour and minute shown in the clock dialog's header.
    function clockHeader() {
        const ov = document.querySelector('.cdk-overlay-container');
        const vals = ov ? Array.from(ov.querySelectorAll('.timepicker-header input')).map((i) => i.value) : [];
        return { h: vals[0], m: vals[1] };
    }

    async function setClockTime(input, value) {
        const m = String(value).trim().match(/^(\d{1,2})[:.](\d{2})/);
        if (!m) return 'time must be HH:MM (24h), got "' + value + '"';
        const hour = Number(m[1]), minute = Number(m[2]);
        if (hour > 23 || minute > 59) return 'invalid time "' + value + '"';

        input.click();                                   // opens the clock
        if (!(await waitFor('.clock-face', 3000))) return 'clock did not open - pick the time by hand';

        // Hour (retry once if the header shows a different hour).
        for (let i = 0; i < 2; i++) {
            const face = await waitStable('.clock-face');
            clickClock(face, hour, 'h');                 // hour -> moves to minutes
            await sleep(500);
            const hh = clockHeader().h;
            if (hh === undefined || Number(hh) === hour) break;
            // wrong hour: go back to the hour face and try again
            const hourCtl = document.querySelector('.cdk-overlay-container .timepicker-header input');
            if (hourCtl) { hourCtl.click(); hourCtl.dispatchEvent(new Event('focus', { bubbles: true })); await sleep(400); }
        }
        const mface = await waitStable('.clock-face');
        if (mface) clickClock(mface, minute, 'm');
        await sleep(400);

        // Confirm: the OK button (last button in the dialog actions).
        const actions = document.querySelector('.cdk-overlay-container [mat-dialog-actions], .cdk-overlay-container .mat-dialog-actions, .cdk-overlay-container .mat-mdc-dialog-actions');
        const buttons = Array.from((actions || document.querySelector('.cdk-overlay-container')).querySelectorAll('button'));
        const ok = buttons.find((b) => /^(OK|SET|DONE|CONFIRM)$/i.test(b.textContent.trim())) || buttons[buttons.length - 1];
        if (!ok) return 'OK button not found - press OK by hand';
        ok.click();
        await sleep(400);

        const want = String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
        const got = input.value.trim();
        return got.startsWith(want) || got === hour + ':' + String(minute).padStart(2, '0')
            ? 'ok'
            : 'clock shows "' + got + '" instead of ' + want + ' - correct by hand';
    }

    // Fields Angular still marks invalid on the step that is showing.
    function invalidFields() {
        return Array.from(document.querySelectorAll('[formcontrolname].ng-invalid'))
            .filter(onVisibleStep)
            .map((el) => el.getAttribute('formcontrolname'));
    }

    function closePanel(el) {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
        const backdrop = document.querySelector('.cdk-overlay-backdrop');
        if (backdrop) backdrop.click();
    }

    // Wait until no dropdown list or dialog is open.
    async function waitOverlaysClosed() {
        for (let t = 0; t < 3000; t += 100) {
            if (!document.querySelector('.cdk-overlay-container .cdk-overlay-pane mat-option, .cdk-overlay-container mat-dialog-container, .cdk-overlay-container .mat-dialog-container, .cdk-overlay-container .mat-mdc-dialog-container')) return;
            await sleep(100);
        }
    }

    async function setSelect(el, value) {
        const wanted = norm(value);
        const current = el.querySelector('.mat-select-value-text');
        if (current && norm(current.textContent) === wanted) return 'ok';

        (el.querySelector('.mat-select-trigger') || el).click();

        // Read only this dropdown's own list (id "<select id>-panel"), so a
        // list or dialog still closing elsewhere can't be picked by mistake.
        const panelSel = el.id ? '#' + CSS.escape(el.id + '-panel') + ' mat-option' : '.cdk-overlay-container mat-option';
        let opts = [];
        for (let i = 0; i < 30; i++) {            // wait up to 3 s for the list
            await sleep(100);
            opts = Array.from(document.querySelectorAll(panelSel));
            if (opts.length) break;
        }
        if (!opts.length) { closePanel(el); await sleep(300); return 'no options'; }

        const text = (o) => norm(o.textContent);
        const opt = opts.find((o) => text(o) === wanted)
            || opts.find((o) => text(o).startsWith(wanted))
            || opts.find((o) => text(o).includes(wanted));

        if (!opt) {
            const list = opts.slice(0, 15).map((o) => o.textContent.trim()).join(', ');
            closePanel(el);
            await sleep(300);
            return 'no match for "' + value + '". Options: ' + list + (opts.length > 15 ? ' ...' : '');
        }

        opt.scrollIntoView({ block: 'nearest' });
        opt.click();
        await sleep(400);
        // Confirm the dropdown now shows the chosen value.
        const shown = el.querySelector('.mat-select-value-text');
        if (shown && norm(shown.textContent) !== norm(opt.textContent)) {
            return 'chose "' + opt.textContent.trim() + '" but form shows "' + shown.textContent.trim() + '"';
        }
        if (!shown) return 'value did not stick - choose by hand';
        return 'ok';
    }

    function setPhoto(photo) {
        const input = document.getElementById('imageUpload');
        if (!input) return 'upload box not found';
        const [meta, b64] = photo.dataUrl.split(',');
        const type = (meta.match(/data:(.*?);/) || [])[1] || 'image/jpeg';
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const file = new File([bytes], photo.name || 'photo.jpg', { type });
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        fire(input, 'change');
        return 'ok';
    }

    window.formIIIFill = async function (raw, photo) {
        // Normalise keys (new keys win over old aliases).
        const data = {};
        const entries = Object.entries(raw).filter(([, v]) => v !== null && v !== undefined && v !== '');
        for (const [k, v] of entries) {
            if (!(k in ALIASES)) data[k] = String(v);
        }
        for (const [k, v] of entries) {
            const key = ALIASES[k];
            if (key && !(key in data)) data[key] = String(v);
        }

        const report = { filled: [], skipped: [], failed: [], invalid: [], checkout: '' };

        // 1. Text, date and time fields (all steps - harmless to refill).
        // Arrival date before duration (checkout is calculated from both).
        const ORDER = ['dateOfArrivalInHotel', 'durationofstay'];
        const keys = Object.keys(data).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
        for (const key of keys) {
            const value = data[key];
            if (SELECTS.includes(key) || SKIP.includes(key) || key === TIME_KEY) continue;
            const el = document.querySelector('input[formcontrolname="' + key + '"], textarea[formcontrolname="' + key + '"]');
            if (!el) continue;
            if (el.disabled) continue;
            setText(el, value);
            if (onVisibleStep(el)) report.filled.push(key);   // count only this step's fields
        }

        // 2. Dropdowns - only on the step that is showing.
        for (const key of SELECTS) {
            if (!(key in data)) continue;
            const el = document.querySelector('mat-select[formcontrolname="' + key + '"]');
            if (!el) continue;
            if (!onVisibleStep(el)) { report.skipped.push(key); continue; }
            await waitOverlaysClosed();
            let res = await setSelect(el, data[key]);
            if (res === 'no options') {              // list loads late - try again
                await sleep(1000);
                res = await setSelect(el, data[key]);
            }
            if (res === 'ok') report.filled.push(key);
            else report.failed.push(key + ': ' + res);
            if (key === 'visatype') await sleep(800);   // let subtypes load
        }

        // 2b. Time of arrival - picked on the clock (typing crashes it).
        // Done after the dropdowns so the clock dialog can't get in their way.
        await waitOverlaysClosed();
        if (TIME_KEY in data) {
            const el = document.querySelector('input[formcontrolname="' + TIME_KEY + '"]');
            if (el && onVisibleStep(el)) {
                const res = await setClockTime(el, data[TIME_KEY]);
                if (res === 'ok') report.filled.push(TIME_KEY);
                else report.failed.push(TIME_KEY + ': ' + res);
            } else if (el) {
                report.skipped.push(TIME_KEY);
            }
        }

        // 3. Photo - only when the Photo Upload step is showing.
        // If a photo is already there, the upload box is hidden behind
        // "Choose different photo" - click that first.
        if (photo) {
            const step3 = Array.from(document.querySelectorAll('.mat-horizontal-stepper-content'))
                .find((p) => p.getAttribute('aria-expanded') === 'true' && /Upload your photo/i.test(p.textContent));
            if (step3) {
                if (!document.getElementById('imageUpload')) {
                    const again = Array.from(step3.querySelectorAll('button'))
                        .find((b) => /choose different photo/i.test(b.textContent));
                    if (again) { again.click(); await waitFor('#imageUpload', 3000); }
                }
                const res = setPhoto(photo);
                if (res === 'ok') report.filled.push('photo');
                else report.failed.push('photo: ' + res);
            }
        }

        await sleep(300);
        report.invalid = invalidFields();
        const co = document.querySelector('[formcontrolname="expectedCheckoutDate"]');
        if (co && onVisibleStep(co)) report.checkout = co.value || '(empty)';
        return report;
    };

    // ---- One click for all three steps ----------------------------------
    // Fill the step that is showing, then keep watching the form: when you
    // press Next, the new step is filled automatically. A small message on
    // the page tells what happened on each step.

    function currentStep() {
        const panels = Array.from(document.querySelectorAll('.mat-horizontal-stepper-content'));
        return panels.findIndex((p) => p.getAttribute('aria-expanded') === 'true');
    }

    function summary(r) {
        let msg = 'Filled: ' + r.filled.length;
        if (r.failed.length) msg += '\nCheck by hand:\n- ' + r.failed.join('\n- ');
        if (r.checkout) msg += '\nExpected checkout: ' + r.checkout;
        if (r.invalid.length) msg += '\nStill INVALID (fix before Next):\n- ' + r.invalid.join('\n- ');
        return msg;
    }

    function toast(title, text, bad, where) {
        const id = 'formIII-autofill-toast' + (where ? '-' + where : '');
        let box = document.getElementById(id);
        if (!box) {
            box = document.createElement('div');
            box.id = id;
            box.style.cssText = 'position:fixed;' + (where === 'bottom' ? 'bottom' : 'top') +
                ':12px;right:12px;z-index:2147483647;max-width:340px;' +
                'padding:10px 30px 10px 12px;border-radius:6px;font:13px/1.4 sans-serif;white-space:pre-wrap;' +
                'box-shadow:0 2px 10px rgba(0,0,0,.3);color:#fff;';
            const x = document.createElement('span');
            x.textContent = '\u00d7';
            x.style.cssText = 'position:absolute;top:4px;right:10px;cursor:pointer;font-size:18px;';
            x.onclick = () => box.remove();
            box.appendChild(x);
            box.appendChild(document.createElement('div'));
            document.body.appendChild(box);
        }
        box.style.background = bad ? '#b00020' : '#006600';
        box.lastChild.textContent = 'Form III Autofill - ' + title + '\n' + text;
        clearTimeout(box._t);
        if (!bad) box._t = setTimeout(() => box.remove(), 12000);
    }

    const STEP_NAMES = ['Step 1 (Foreigner details)', 'Step 2 (Check-in)', 'Step 3 (Photo)'];

    // ---- Form III Id back to Frappe -------------------------------------
    // The portal shows "Form III Id: 2810264M2FHT" once step 1 is saved.
    function portalFormId() {
        const m = document.body.innerText.match(/Form III Id\s*:\s*([A-Z0-9]{6,20})/i);
        return m ? m[1].toUpperCase() : null;
    }

    // Which Frappe record gets the Form III Id: a Guest Stay, or a People record.
    function frappeTarget(raw) {
        if (raw.frappe_stay) return { doctype: 'Guest Stay', name: raw.frappe_stay };
        if (raw.frappe_doctype && raw.frappe_doc) return { doctype: raw.frappe_doctype, name: raw.frappe_doc };
        return null;
    }

    function sendIdToFrappe(raw, id) {
        const t = frappeTarget(raw);
        return new Promise((resolve) => {
            chrome.runtime.sendMessage(
                { type: 'form3-id', doctype: t.doctype, name: t.name, site: raw.frappe_site, id },
                (res) => resolve(res || { ok: false, msg: (chrome.runtime.lastError || {}).message || 'no reply' })
            );
        });
    }

    window.formIIIAuto = async function (raw, photo) {
        if (window.__formIIIWatch) clearInterval(window.__formIIIWatch);
        const done = new Set();
        let busy = false;
        let sentId = null, sending = false;

        async function trySendId() {
            const target = frappeTarget(raw);
            if (!target || sending) return;
            const id = portalFormId();
            if (!id || id === sentId) return;
            sending = true;
            const r = await sendIdToFrappe(raw, id);
            sending = false;
            sentId = id;                             // one try per id - no repeated popups
            const label = target.doctype + ' ' + target.name;
            if (r.ok) toast('Frappe', 'Form III Id ' + id + ' saved to ' + label +
                (target.doctype === 'Guest Stay'
                    ? ' (' + (r.status || 'Draft') + ').\nAfter the final submit, set it to Submitted in Frappe.'
                    : '.'), false, 'bottom');
            else toast('Frappe', 'Could not save Form III Id ' + id + ' to ' + label + ':\n' + r.msg +
                '\nEnter it in Frappe by hand.', true, 'bottom');
        }

        async function fillNow() {
            const step = currentStep();
            busy = true;
            try {
                await sleep(700);                    // let the step finish appearing
                const r = await window.formIIIFill(raw, photo);
                done.add(step);
                const bad = r.failed.length > 0 || r.invalid.length > 0;
                const next = step < 2 ? '\nPress Next - the next step fills by itself.' : '';
                toast(STEP_NAMES[step] || 'Step', summary(r) + (bad ? '' : next), bad);
                return r;
            } finally {
                busy = false;
            }
        }

        const first = await fillNow();

        // Watch for Next / Prev for up to 20 minutes.
        const started = Date.now();
        window.__formIIIWatch = setInterval(async () => {
            if (Date.now() - started > 20 * 60 * 1000 || !document.querySelector('.mat-horizontal-stepper-content')) {
                clearInterval(window.__formIIIWatch);
                return;
            }
            if (busy) return;
            trySendId();
            const step = currentStep();
            if (step >= 0 && !done.has(step)) {
                if (step === 2 && !photo) done.add(step);   // nothing to do on step 3
                else await fillNow();
            }
            if (done.has(0) && done.has(1) && done.has(2) && (sentId || !frappeTarget(raw))) {
                clearInterval(window.__formIIIWatch);
            }
        }, 800);

        trySendId();                                 // editing a draft: Id is already shown
        return first;
    };
})();
