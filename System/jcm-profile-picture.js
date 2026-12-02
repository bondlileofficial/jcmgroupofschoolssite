(function (root) {
  const MAX_FILE_SIZE = 8 * 1024 * 1024;
  const MAX_PIXELS = 40 * 1000 * 1000;
  const OUTPUT_SIZE = 256;

  function cropRect(width, height, zoom, horizontal, vertical) {
    const side = Math.min(width, height) / zoom;
    return {
      x: (width - side) * horizontal / 100,
      y: (height - side) * vertical / 100,
      side
    };
  }

  if (typeof module !== 'undefined') {
    module.exports = { cropRect, MAX_FILE_SIZE, MAX_PIXELS, OUTPUT_SIZE };
    return;
  }

  let picture = null;
  let generation = 0;
  let panel = null;

  function renderAvatar() {
    const avatar = document.querySelector('.admin .avatar');
    if (!avatar) return;
    const current = avatar.querySelector('img');
    if (!picture) {
      if (current) avatar.textContent = avatar.dataset.initials || 'A';
      return;
    }
    if (current && current.getAttribute('src') === picture) return;
    if (!current) avatar.dataset.initials = avatar.textContent;
    const image = document.createElement('img');
    image.src = picture;
    image.alt = '';
    avatar.replaceChildren(image);
  }

  async function signedInClient() {
    const status = await root.jcmSupabaseReady;
    if (!status || !status.enabled) throw new Error('Profile pictures require a configured Supabase connection.');
    const { data, error } = await status.client.auth.getSession();
    if (error) throw error;
    if (!data.session || !data.session.user) throw new Error('Sign in with your Supabase account to use a profile picture.');
    return { client: status.client, userId: data.session.user.id };
  }

  async function load() {
    const request = ++generation;
    picture = null;
    renderAvatar();
    try {
      const { client, userId } = await signedInClient();
      const { data, error } = await client.from('jcm_user_profiles')
        .select('picture').eq('user_id', userId).maybeSingle();
      if (error) throw error;
      if (request !== generation) return;
      picture = data && data.picture;
      renderAvatar();
    } catch (error) {
      if (request !== generation) return;
      console.error('Could not load profile picture', error);
      root.jcmShowSyncNotice?.(`Could not load profile picture: ${error.message || error}`, 'error');
    }
  }

  function close() {
    if (panel) panel.remove();
    panel = null;
  }

  function clear() {
    generation++;
    picture = null;
    close();
    renderAvatar();
  }

  function open() {
    if (panel) return;
    const dialog = document.createElement('div');
    panel = dialog;
    dialog.className = 'jcm-profile-overlay';
    dialog.innerHTML = `<section class="jcm-profile-dialog" role="dialog" aria-modal="true" aria-labelledby="jcm-profile-title">
      <h2 id="jcm-profile-title">Profile picture</h2>
      <p>Choose an image, then adjust the crop before saving.</p>
      <label for="jcm-profile-file">Choose an image (JPEG, PNG or WebP; maximum 8 MB)</label>
      <input id="jcm-profile-file" type="file" accept="image/jpeg,image/png,image/webp">
      <canvas id="jcm-profile-preview" width="256" height="256" aria-label="Profile picture crop preview"></canvas>
      <div class="jcm-profile-controls">
        <label for="jcm-profile-zoom">Zoom</label><input id="jcm-profile-zoom" type="range" min="1" max="4" step="0.05" value="1">
        <label for="jcm-profile-x">Horizontal position</label><input id="jcm-profile-x" type="range" min="0" max="100" value="50">
        <label for="jcm-profile-y">Vertical position</label><input id="jcm-profile-y" type="range" min="0" max="100" value="50">
      </div>
      <p class="jcm-profile-error" role="alert"></p>
      <div class="jcm-profile-actions"><button type="button" class="jcm-profile-cancel">Cancel</button><button type="button" class="jcm-profile-save" disabled>Save picture</button></div>
    </section>`;
    document.body.appendChild(dialog);
    const file = dialog.querySelector('#jcm-profile-file');
    const canvas = dialog.querySelector('#jcm-profile-preview');
    const zoom = dialog.querySelector('#jcm-profile-zoom');
    const x = dialog.querySelector('#jcm-profile-x');
    const y = dialog.querySelector('#jcm-profile-y');
    const errorBox = dialog.querySelector('.jcm-profile-error');
    const save = dialog.querySelector('.jcm-profile-save');
    const cancel = dialog.querySelector('.jcm-profile-cancel');
    let image = null;
    let selection = 0;

    function draw() {
      if (!image) return;
      const rect = cropRect(image.naturalWidth, image.naturalHeight, Number(zoom.value), Number(x.value), Number(y.value));
      canvas.getContext('2d').drawImage(image, rect.x, rect.y, rect.side, rect.side, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
    }
    function report(error) {
      errorBox.textContent = error.message || String(error);
    }
    [zoom, x, y].forEach((input) => input.addEventListener('input', draw));
    file.addEventListener('change', () => {
      const request = ++selection;
      image = null;
      save.disabled = true;
      canvas.getContext('2d').clearRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      errorBox.textContent = '';
      const selected = file.files[0];
      if (!selected) return;
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(selected.type)) {
        report(new Error('Choose a JPEG, PNG or WebP image.'));
        return;
      }
      if (selected.size > MAX_FILE_SIZE) {
        report(new Error('The image must be 8 MB or smaller.'));
        return;
      }
      const url = URL.createObjectURL(selected);
      const candidate = new Image();
      candidate.onload = () => {
        URL.revokeObjectURL(url);
        if (request !== selection || panel !== dialog) return;
        if (!candidate.naturalWidth || !candidate.naturalHeight || candidate.naturalWidth * candidate.naturalHeight > MAX_PIXELS) {
          report(new Error('The image is too large to process. Choose an image under 40 megapixels.'));
          return;
        }
        image = candidate;
        zoom.value = '1';
        x.value = y.value = '50';
        draw();
        save.disabled = false;
      };
      candidate.onerror = () => {
        URL.revokeObjectURL(url);
        if (request === selection && panel === dialog) report(new Error('The image could not be opened. Choose another image.'));
      };
      candidate.src = url;
    });
    cancel.addEventListener('click', close);
    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !cancel.disabled) close();
    });
    save.addEventListener('click', async () => {
      if (!image) return;
      save.disabled = true;
      cancel.disabled = true;
      file.disabled = true;
      [zoom, x, y].forEach((input) => { input.disabled = true; });
      errorBox.textContent = '';
      const request = ++generation;
      try {
        const { client, userId } = await signedInClient();
        if (request !== generation || panel !== dialog) return;
        const value = canvas.toDataURL('image/jpeg', 0.85);
        const { error } = await client.from('jcm_user_profiles').upsert({ user_id: userId, picture: value, updated_at: new Date().toISOString() });
        if (error) throw error;
        if (request !== generation || panel !== dialog) return;
        picture = value;
        renderAvatar();
        close();
        root.jcmShowSyncNotice?.('Profile picture saved to Supabase.', 'success');
      } catch (error) {
        if (request === generation && panel === dialog) report(error);
      } finally {
        save.disabled = false;
        cancel.disabled = false;
        file.disabled = false;
        [zoom, x, y].forEach((input) => { input.disabled = false; });
      }
    });
    file.focus();
  }

  function decorate() {
    const top = document.querySelector('.top');
    if (!top) return;
    if (!document.getElementById('jcm-profile-button')) {
      const button = document.createElement('button');
      button.id = 'jcm-profile-button';
      button.className = 'ib';
      button.type = 'button';
      button.textContent = 'Profile picture';
      button.addEventListener('click', open);
      top.appendChild(button);
    }
    renderAvatar();
  }

  root.jcmProfilePicture = { load, clear, decorate };
})(typeof window !== 'undefined' ? window : globalThis);
