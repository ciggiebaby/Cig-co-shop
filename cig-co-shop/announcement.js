// Site-wide delivery note. Stays up through Sun Dec 13, 2026 and is removed
// at Mon Dec 14, 2026 00:00 America/New_York. December is EST (UTC-5); the
// offset is fixed so the cutoff does not depend on the browser's zone.
const ANNOUNCEMENT_TEXT = "Order by 12/13 for Christmas delivery on bags, totes and sleeves";
const ANNOUNCEMENT_HIDE_AT = "2026-12-14T00:00:00-05:00";

function announcementHideAtMs() {
  return Date.parse(ANNOUNCEMENT_HIDE_AT);
}

// Visible while `nowMs` is strictly before the New York cutoff.
function announcementVisible(nowMs, hideAtMs) {
  const end = hideAtMs == null ? announcementHideAtMs() : hideAtMs;
  return Number.isFinite(nowMs) && Number.isFinite(end) && nowMs < end;
}

function applyAnnouncement(root, nowMs) {
  if (!root) return false;
  if (announcementVisible(nowMs)) return true;
  if (typeof root.remove === "function") root.remove();
  else if (root.parentNode) root.parentNode.removeChild(root);
  return false;
}

if (typeof document !== "undefined" && document.getElementById) {
  applyAnnouncement(document.getElementById("site-announce"), Date.now());
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    ANNOUNCEMENT_TEXT,
    ANNOUNCEMENT_HIDE_AT,
    announcementHideAtMs,
    announcementVisible,
    applyAnnouncement,
  };
}
