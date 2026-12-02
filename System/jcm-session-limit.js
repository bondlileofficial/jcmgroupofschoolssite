(function (root) {
  const LIMIT_MS = 10 * 60 * 1000;
  const KEY = 'jcm-session-deadline-v1';

  function create(storage, now, schedule, cancel, onExpire) {
    let timer = null;
    let current = null;

    function read() {
      const raw = storage.getItem(KEY);
      if (!raw) return null;
      try {
        const value = JSON.parse(raw);
        if (typeof value.identity !== 'string' || !Number.isFinite(value.deadline)) throw new Error('Invalid session deadline.');
        return value;
      } catch (error) {
        throw new Error('Could not verify the session deadline. Sign in again.');
      }
    }

    function check() {
      try {
        return checkStored();
      } catch (error) {
        stop();
        onExpire('error', error);
        return false;
      }
    }

    function checkStored() {
      if (!current) return false;
      const saved = read();
      if (!saved || saved.identity !== current.identity || saved.deadline !== current.deadline) {
        stop();
        onExpire('changed');
        return false;
      }
      if (now() >= current.deadline) {
        storage.removeItem(KEY);
        stop();
        onExpire('expired');
        return false;
      }
      if (timer !== null) cancel(timer);
      timer = schedule(check, Math.max(0, current.deadline - now()));
      return true;
    }

    function stop() {
      if (timer !== null) cancel(timer);
      timer = null;
      current = null;
    }

    function start(identity, fresh) {
      stop();
      if (!identity) throw new Error('Could not identify the sign-in session.');
      const saved = fresh ? { identity, deadline: now() + LIMIT_MS } : read();
      if (!saved || saved.identity !== identity || saved.deadline <= now() || saved.deadline > now() + LIMIT_MS) return false;
      if (fresh) storage.setItem(KEY, JSON.stringify(saved));
      current = saved;
      return check();
    }

    function clear() {
      const saved = read();
      if (current && saved && saved.identity === current.identity && saved.deadline === current.deadline) storage.removeItem(KEY);
      stop();
    }

    return { start, check, clear, stop };
  }

  const api = { create, LIMIT_MS, KEY };
  if (typeof module !== 'undefined') module.exports = api;
  else root.JCMSessionLimit = api;
})(typeof window !== 'undefined' ? window : globalThis);
