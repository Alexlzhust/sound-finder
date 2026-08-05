(function expose(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SoundFinderUI = api;
}(typeof globalThis === 'object' ? globalThis : this, function createUIState() {
  const STATES = new Set(['liked', 'neutral', 'skipped']);

  function nextFeedback(current, action) {
    if (!STATES.has(action)) throw new TypeError('invalid feedback action');
    return current === action ? null : action;
  }

  function feedbackEffects(previous, next) {
    return {
      likedDelta: Number(next === 'liked') - Number(previous === 'liked'),
      blocked: next === 'neutral' || next === 'skipped',
    };
  }

  function setProgress(bar, ratio) {
    if (!bar) return false;
    const safeRatio = Math.max(0, Math.min(1, Number(ratio) || 0));
    bar.style.width = `${safeRatio * 100}%`;
    return true;
  }

  function limitProfileTags(tags) {
    return Array.isArray(tags) ? tags.slice(0, 4) : [];
  }

  return { feedbackEffects, limitProfileTags, nextFeedback, setProgress };
}));
