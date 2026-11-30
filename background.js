// background.js - saves the portal's Form III Id back into Frappe.
// It runs the call inside the user's open Frappe tab, so it uses their normal
// Frappe login (no API keys) and only works for records they may edit.
//
// Only these targets are accepted (a pasted JSON cannot call anything else):
//   Guest Stay -> JSON "frappe_stay": "<stay>"
//   People     -> JSON "frappe_doctype": "People", "frappe_doc": "<people>"
const TARGETS = {
    'Guest Stay': { method: 'register_of_residence.register_of_residence.guest_access.set_form3_id', arg: 'stay' },
    'People': { method: 'register_of_residence.register_of_residence.doctype.people.people.set_form3_id', arg: 'people' },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'form3-id') {
        saveFormId(msg).then(sendResponse);
        return true;                                  // reply comes later
    }
});

async function saveFormId({ doctype, name, site, id }) {
    const target = TARGETS[doctype];
    if (!target || !name) return { ok: false, msg: 'unknown Frappe record in the JSON' };

    let origin;
    try { origin = new URL(site).origin; } catch (e) { return { ok: false, msg: 'no Frappe site in the JSON' }; }

    const tabs = await chrome.tabs.query({ url: origin + '/*' });
    const tab = tabs.find((t) => /\/app(\/|$)/.test(t.url)) || tabs[0];
    if (!tab) return { ok: false, msg: 'open ' + origin + ' in a tab (logged in)' };

    const args = { [target.arg]: name, form3_id: id };
    try {
        const [res] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: 'MAIN',
            args: [target.method, args],
            func: (method, args) => {
                if (!window.frappe || !frappe.xcall) return { ok: false, msg: 'the Frappe tab is not logged in' };
                return frappe.xcall(method, args).then(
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
