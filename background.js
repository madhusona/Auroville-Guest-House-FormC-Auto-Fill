// background.js - saves the portal's Form III Id into the Frappe Guest Stay.
// It runs the call inside the user's open Frappe tab, so it uses their normal
// Frappe login (no API keys) and only works for stays they may edit.

const SET_ID = 'register_of_residence.register_of_residence.guest_access.set_form3_id';

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'form3-id') {
        saveFormId(msg).then(sendResponse);
        return true;                                  // reply comes later
    }
});

async function saveFormId({ stay, site, id }) {
    let origin;
    try { origin = new URL(site).origin; } catch (e) { return { ok: false, msg: 'no Frappe site in the JSON' }; }

    const tabs = await chrome.tabs.query({ url: origin + '/*' });
    const tab = tabs.find((t) => /\/app(\/|$)/.test(t.url)) || tabs[0];
    if (!tab) return { ok: false, msg: 'open ' + origin + ' in a tab (logged in)' };

    try {
        const [res] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: 'MAIN',
            args: [SET_ID, stay, id],
            func: (method, stay, id) => {
                if (!window.frappe || !frappe.xcall) return { ok: false, msg: 'the Frappe tab is not logged in' };
                return frappe.xcall(method, { stay, form3_id: id }).then(
                    (r) => ({ ok: true, status: r && r.status }),
                    (e) => ({ ok: false, msg: String((e && e.message) || e || 'Frappe refused') })
                );
            },
        });
        return (res && res.result) || { ok: false, msg: 'no answer from the Frappe tab' };
    } catch (e) {
        return { ok: false, msg: e.message };
    }
}
