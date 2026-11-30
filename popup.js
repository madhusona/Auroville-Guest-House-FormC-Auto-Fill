// popup.js - v2 (Manifest V3, new Form III portal)
// ------------------------------------------------------------------

const jsonBox = document.getElementById('json');
const photoInput = document.getElementById('photo');
const photoName = document.getElementById('photo_name');
const statusBox = document.getElementById('status');

// The popup closes whenever you click on the page, so the JSON and photo
// are kept in storage and reloaded each time the popup opens.
chrome.storage.local.get(['fill_form_json', 'fill_form_photo'], (s) => {
    if (s.fill_form_json) jsonBox.value = s.fill_form_json;
    if (s.fill_form_photo) photoName.textContent = 'Photo: ' + s.fill_form_photo.name;
});

jsonBox.addEventListener('input', () => {
    chrome.storage.local.set({ fill_form_json: jsonBox.value });
});

photoInput.addEventListener('change', () => {
    const file = photoInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        const photo = { name: file.name, dataUrl: reader.result };
        chrome.storage.local.set({ fill_form_photo: photo });
        photoName.textContent = 'Photo: ' + file.name;
    };
    reader.readAsDataURL(file);
});

document.getElementById('button_clear').onclick = () => {
    chrome.storage.local.remove(['fill_form_json', 'fill_form_photo']);
    jsonBox.value = '';
    photoInput.value = '';
    photoName.textContent = '';
    statusBox.textContent = '';
};

document.getElementById('button_send_json').onclick = async () => {
    let data;
    try {
        data = JSON.parse(jsonBox.value);
    } catch (e) {
        show('JSON error: ' + e.message, true);
        return;
    }
    chrome.storage.local.set({ fill_form_json: jsonBox.value });

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // Photo: from the JSON "photo" key (web link or Downloads file name),
    // otherwise the one picked by hand in this popup.
    let photo = null, photoNote = '';
    const photoRef = data.photo || data.photo_url || data.photo_file;
    if (photoRef) {
        try {
            photo = await loadPhoto(String(photoRef));
            photoName.textContent = 'Photo: ' + photo.name + ' (from JSON)';
        } catch (e) {
            photoNote = '\nPhoto not loaded: ' + e.message;
        }
    }
    if (!photo) {
        const s = await chrome.storage.local.get('fill_form_photo');
        photo = s.fill_form_photo || null;
    }

    show('Filling...');
    try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['inject.js'] });
        const [res] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: (d, p) => window.formIIIAuto(d, p),
            args: [data, photo || null]
        });
        const r = res.result;
        let msg = 'Filled: ' + r.filled.length;
        if (r.skipped.length) msg += '\nFilled automatically after you press Next: ' + r.skipped.join(', ');
        if (r.failed.length) msg += '\nCheck by hand:\n- ' + r.failed.join('\n- ');
        if (r.checkout) msg += '\nExpected checkout: ' + r.checkout;
        msg += photoNote;
        if (r.invalid.length) msg += '\nStill INVALID (fix these before Next):\n- ' + r.invalid.join('\n- ');
        show(msg, r.failed.length > 0 || r.invalid.length > 0);
    } catch (e) {
        show('Could not fill this page: ' + e.message, true);
    }
};

function show(text, isError) {
    statusBox.textContent = text;
    statusBox.style.color = isError ? '#b00020' : '#006600';
}

// ---- Photo loading -------------------------------------------------------

function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('could not read image'));
        reader.readAsDataURL(blob);
    });
}

// "https://..." -> download it (uses your Frappe login).
// "name.jpg"    -> newest file with that name in Chrome's download list.
async function loadPhoto(ref) {
    if (/^https?:\/\//i.test(ref)) {
        const res = await fetch(ref, { credentials: 'include' });
        if (!res.ok) throw new Error('link returned ' + res.status);
        const blob = await res.blob();
        if (!blob.type.startsWith('image/')) throw new Error('link is not an image (are you logged in to Frappe?)');
        const name = decodeURIComponent(ref.split('?')[0].split('/').pop()) || 'photo.jpg';
        return { name, dataUrl: await blobToDataUrl(blob) };
    }
    return loadDownloadedFile(ref);
}

// Turn a local path into a file:// URL.
function fileUrl(path) {
    return path.startsWith('/')
        ? 'file://' + path.split('/').map(encodeURIComponent).join('/')
        : 'file:///' + path.replace(/\\/g, '/').split('/')
            .map((seg) => (/^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg))).join('/');
}

function readLocalFile(path) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('GET', fileUrl(path));
        xhr.responseType = 'blob';
        xhr.onload = () => (xhr.response && xhr.response.size ? resolve(xhr.response)
            : reject(new Error('could not read ' + path + ' (status ' + xhr.status + ')')));
        xhr.onerror = () => reject(new Error('Chrome blocked reading ' + path));
        xhr.send();
    });
}

const IMG = /\.(jpe?g|png)$/i;
const baseName = (p) => p.split(/[\\/]/).pop();
const dirName = (p) => p.slice(0, p.length - baseName(p).length);
// "B.JPG", "b (1).jpeg" and "b.jpeg" all count as the same photo.
const stem = (n) => n.toLowerCase().replace(/\.(jpe?g|png)$/, '').replace(/ \(\d+\)$/, '');

async function recentDownloads() {
    return chrome.downloads.search({ orderBy: ['-startTime'], state: 'complete', limit: 500 });
}

async function loadDownloadedFile(fileName) {
    const allowed = await new Promise((r) => chrome.extension.isAllowedFileSchemeAccess(r));
    if (!allowed) {
        throw new Error('turn on "Allow access to file URLs" for this extension in chrome://extensions');
    }
    const want = baseName(fileName);
    const items = await recentDownloads();

    // 1. Chrome's download list (newest first).
    const hit = items.find((d) => IMG.test(d.filename) && stem(baseName(d.filename)) === stem(want));
    const tried = [];
    if (hit) {
        try { return await toPhoto(hit.filename); } catch (e) { tried.push(e.message); }
    }

    // 2. Not downloaded by Chrome (copied / saved by another app)?
    //    Look for it in the folder(s) Chrome downloads to.
    const dirs = [...new Set(items.map((d) => dirName(d.filename)))].slice(0, 3);
    for (const dir of dirs) {
        for (const name of [want, want.replace(/\.jpeg$/i, '.jpg'), want.replace(/\.jpg$/i, '.jpeg')]) {
            try { return await toPhoto(dir + name); } catch (e) { tried.push(e.message); }
        }
    }

    const recent = items.filter((d) => IMG.test(d.filename)).slice(0, 3).map((d) => baseName(d.filename));
    throw new Error('"' + want + '" not found' +
        (dirs.length ? ' in ' + dirs[0] : ' (Chrome has no downloads yet)') +
        (recent.length ? '. Latest downloaded photos: ' + recent.join(', ') : '') +
        (tried.length ? '. (' + tried[0] + ')' : ''));
}

async function toPhoto(path) {
    const blob = await readLocalFile(path);
    const type = /\.png$/i.test(path) ? 'image/png' : 'image/jpeg';
    return { name: baseName(path), dataUrl: await blobToDataUrl(new Blob([blob], { type })) };
}

// ---- "Use last downloaded photo" button ------------------------------------
// Takes the newest .jpg/.jpeg/.png in Chrome's download list (e.g. the photo
// you just downloaded from Frappe) and keeps it for the Photo Upload step.
document.getElementById('button_last_photo').onclick = async () => {
    try {
        const allowed = await new Promise((r) => chrome.extension.isAllowedFileSchemeAccess(r));
        if (!allowed) throw new Error('turn on "Allow access to file URLs" for this extension in chrome://extensions');
        const items = (await recentDownloads()).filter((d) => IMG.test(d.filename));
        if (!items.length) throw new Error('no downloaded photo found');
        const photo = await toPhoto(items[0].filename);
        await chrome.storage.local.set({ fill_form_photo: photo });
        const mins = Math.round((Date.now() - new Date(items[0].startTime)) / 60000);
        photoName.textContent = 'Photo: ' + photo.name + ' (downloaded ' + mins + ' min ago) - check it is this guest';
        show('Photo ready. It is attached on the Photo Upload step.');
    } catch (e) {
        show('Photo not loaded: ' + e.message, true);
    }
};
