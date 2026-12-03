/**
 * GSC Student Attendance Management System — Formal Admin Web Portal
 * Backend: Google Apps Script Web App -> Google Sheets (12-Sheet Database)
 * Access: Admin Only (uses the same Admin password configured in AdminUsers sheet)
 */

const GAS_WEB_APP_URL =
  "https://script.google.com/macros/s/AKfycbx9N3p8e3upDgru-XRR2g8yM_ew-otAc4bJCEmkkGwXpF7uJbjtBcAJsmvQtdFlRzyEfg/exec";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

const SESSION_KEY = "gsc_web_admin_session_v1";
const THEME_KEY = "gsc_web_theme_v1";
const CACHE_KEY = "gsc_web_cache_v1";
const OFFLINE_QUEUE_KEY = "gsc_web_offline_queue_v1";

const state = {
  token: "",
  userId: "",
  userName: "",
  deviceId: getOrCreateWebDeviceId(),
  currentView: "dashboard",
  students: [],
  deletedStudentIds: [],
  teachers: [],
  sections: [],
  studentAssignments: [],
  teacherAssignments: [],
  attendance: [],
  holidays: [],
  notifications: [],
  auditLogs: [],
  settings: {},
  devices: [],
  revision: 0,
  checksum: "",
  lastSyncTime: "",
  lastAttFullSyncAt: 0,
  pollTimer: null,
  isSyncing: false
};

// ---------------- UTILITIES & NORMALIZATION ----------------

function getOrCreateWebDeviceId() {
  const key = "gsc_web_device_id";
  let id = localStorage.getItem(key);
  if (!id) {
    id = "WEB-" + Math.random().toString(36).substring(2, 10).toUpperCase();
    localStorage.setItem(key, id);
  }
  return id;
}

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function currentYearMonthStr() {
  return todayStr().slice(0, 7);
}

function monthName(m) {
  return MONTH_NAMES[(Number(m) || 1) - 1] || "January";
}

function formatYearMonthName(ym) {
  const parts = String(ym || "").split("-");
  if (parts.length < 2) return ym;
  return `${monthName(parseInt(parts[1], 10))} ${parts[0]}`;
}

function daysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

function esc(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isActiveStatus(v) {
  return String(v ?? "").trim().toUpperCase() === "ACTIVE";
}

function isDeletedStatus(v) {
  return String(v ?? "").trim().toUpperCase() === "DELETED";
}

function getTeacherStatus(t) {
  const raw = (t && (t.Status || t.AccountStatus)) || "ACTIVE";
  const norm = String(raw).trim().toUpperCase();
  if (norm === "DELETED") return "DELETED";
  return norm === "INACTIVE" ? "INACTIVE" : "ACTIVE";
}

function normalizeIdentityText(val) {
  return String(val ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeId(val) {
  return String(val ?? "").trim();
}

function idKey(val) {
  return String(val ?? "").trim().toUpperCase();
}

function normalizeDateStr(val) {
  const s = String(val ?? "").trim();
  if (!s) return "";
  const isoMatch = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  }
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, "0");
    const day = String(parsed.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }
  return s;
}

function normalizeAttendanceStatus(val) {
  const raw = String(val ?? "").trim().toUpperCase();
  if (!raw || raw === "UNMARKED" || raw === "-") return "";
  if (raw === "P" || raw === "PRESENT") return "P";
  if (raw === "A" || raw === "ABSENT") return "A";
  if (raw === "L" || raw === "LEAVE") return "L";
  if (raw === "H" || raw === "HOLIDAY") return "H";
  return raw;
}

function normalizeStudentRecord(st) {
  if (!st || typeof st !== "object") return st;
  return {
    ...st,
    StudentID: normalizeId(st.StudentID),
    StudentName: String(st.StudentName ?? "").trim(),
    Course: String(st.Course ?? "").trim(),
    SectionID: normalizeId(st.SectionID),
    MobileNumber: String(st.MobileNumber ?? "").trim(),
    ParentEmail: String(st.ParentEmail ?? "").trim(),
    AdmissionDate: normalizeDateStr(st.AdmissionDate),
    Status: String(st.Status ?? "ACTIVE").trim().toUpperCase() || "ACTIVE"
  };
}

function normalizeSectionRecord(sec) {
  if (!sec || typeof sec !== "object") return sec;
  return {
    ...sec,
    SectionID: normalizeId(sec.SectionID),
    CourseName: String(sec.CourseName ?? "").trim(),
    SectionName: String(sec.SectionName ?? "").trim(),
    Status: String(sec.Status ?? "ACTIVE").trim().toUpperCase() || "ACTIVE"
  };
}

function normalizeAttendanceRecord(r) {
  if (!r || typeof r !== "object") return r;
  return {
    ...r,
    AttendanceID: normalizeId(r.AttendanceID),
    AttendanceDate: normalizeDateStr(r.AttendanceDate),
    StudentID: normalizeId(r.StudentID),
    StudentName: String(r.StudentName ?? "").trim(),
    SectionID: normalizeId(r.SectionID),
    Status: normalizeAttendanceStatus(r.Status),
    TeacherID: normalizeId(r.TeacherID),
    Remarks: String(r.Remarks ?? "").trim()
  };
}

function normalizeHolidayRecord(h) {
  if (!h || typeof h !== "object") return h;
  return {
    ...h,
    HolidayDate: normalizeDateStr(h.HolidayDate),
    HolidayName: String(h.HolidayName ?? "").trim(),
    HolidayType: String(h.HolidayType ?? "").trim()
  };
}

function normalizePhoneDigits(val) {
  const d = String(val ?? "").replace(/\D+/g, "");
  return d.length > 10 ? d.slice(-10) : d;
}

function findDuplicateStudentRecord(existingList, { name, mobile, course, sectionId, excludeStudentId = "" }) {
  const normName = normalizeIdentityText(name);
  if (!normName) return null;
  const normMob = normalizePhoneDigits(mobile);
  const normCourse = normalizeIdentityText(course);
  const normSec = idKey(sectionId);
  const exclKey = idKey(excludeStudentId);

  return (
    existingList.find((st) => {
      if (isDeletedStatus(st.Status)) return false;
      if (exclKey && idKey(st.StudentID) === exclKey) return false;
      if (normalizeIdentityText(st.StudentName) !== normName) return false;
      const stMob = normalizePhoneDigits(st.MobileNumber);
      if (normMob && stMob) {
        return normMob === stMob;
      }
      if (!normMob && !stMob) {
        return normalizeIdentityText(st.Course) === normCourse && idKey(st.SectionID) === normSec;
      }
      return false;
    }) || null
  );
}

function dedupeAttendanceList(rows) {
  const map = new Map();
  for (const raw of rows || []) {
    if (!raw) continue;
    const r = normalizeAttendanceRecord(raw);
    if (!r.StudentID || !r.AttendanceDate || !r.Status) continue;
    const key = `${idKey(r.StudentID)}|${r.AttendanceDate}`;
    const prev = map.get(key);
    const rv = Number(r.Version || 1);
    const pv = prev ? Number(prev.Version || 1) : -1;
    if (!prev || rv > pv || (rv === pv && String(r.UpdatedAt || "") >= String(prev.UpdatedAt || ""))) {
      map.set(key, r);
    }
  }
  return Array.from(map.values());
}

function normalizeStateCollections() {
  state.sections = (state.sections || []).map(normalizeSectionRecord);
  const deletedSet = new Set((state.deletedStudentIds || []).map(idKey));
  state.students = (state.students || [])
    .map(normalizeStudentRecord)
    .filter((s) => !isDeletedStatus(s.Status) && !deletedSet.has(idKey(s.StudentID)));
  state.attendance = dedupeAttendanceList(state.attendance || []);
  state.holidays = (state.holidays || []).map(normalizeHolidayRecord);
}

function recalculateLocalSectionCounts() {
  const counts = new Map();
  for (const st of state.students) {
    if (isActiveStatus(st.Status) && st.SectionID) {
      const sk = idKey(st.SectionID);
      counts.set(sk, (counts.get(sk) || 0) + 1);
    }
  }
  state.sections = state.sections.map((sec) => ({
    ...sec,
    TotalStudents: String(counts.get(idKey(sec.SectionID)) || 0)
  }));
}

function generateIdempotencyKey(prefix = "WEB") {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function showToast(msg) {
  const host = document.getElementById("toast-container");
  if (!host) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function formatShortTime(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return "";
  }
}

function setSyncBadge(text, type = "success", metaText = null) {
  const badge = document.getElementById("sync-badge");
  if (badge) {
    badge.textContent = text;
    badge.className = `pill pill-${type}`;
  }
  const metaEl = document.getElementById("sync-meta-text");
  if (metaEl) {
    if (metaText !== null) {
      metaEl.textContent = metaText;
    } else {
      const qLen = getOfflineQueue().length;
      const t = formatShortTime(state.lastSyncTime);
      const parts = [];
      if (t) parts.push(`Synced ${t}`);
      if (qLen > 0) parts.push(`${qLen} pending`);
      metaEl.textContent = parts.join(" • ");
    }
  }
}

function saveWebCache() {
  try {
    const snapshot = {
      settings: state.settings,
      sections: state.sections,
      students: state.students,
      deletedStudentIds: state.deletedStudentIds,
      teachers: state.teachers,
      studentAssignments: state.studentAssignments,
      teacherAssignments: state.teacherAssignments,
      attendance: state.attendance,
      holidays: state.holidays,
      notifications: state.notifications,
      auditLogs: state.auditLogs,
      devices: state.devices,
      revision: state.revision,
      checksum: state.checksum,
      lastSyncTime: state.lastSyncTime
    };
    localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore quota errors
  }
}

function restoreWebCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return false;
    const snap = JSON.parse(raw);
    state.settings = snap.settings || {};
    state.sections = snap.sections || [];
    state.deletedStudentIds = Array.isArray(snap.deletedStudentIds) ? snap.deletedStudentIds : [];
    state.students = (snap.students || []).filter((s) => !isDeletedStatus(s.Status));
    state.teachers = snap.teachers || [];
    state.studentAssignments = snap.studentAssignments || [];
    state.teacherAssignments = snap.teacherAssignments || [];
    state.attendance = snap.attendance || [];
    state.holidays = snap.holidays || [];
    state.notifications = snap.notifications || [];
    state.auditLogs = snap.auditLogs || [];
    state.devices = snap.devices || [];
    state.revision = Number(snap.revision || 0);
    state.checksum = String(snap.checksum || "");
    state.lastSyncTime = snap.lastSyncTime || "";
    normalizeStateCollections();
    recalculateLocalSectionCounts();
    return true;
  } catch {
    return false;
  }
}

function getOfflineQueue() {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(items) {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
  } catch {
    // ignore
  }
}

function enqueueOfflineAction(action, data, label) {
  const queue = getOfflineQueue();
  queue.push({
    id: generateIdempotencyKey("Q"),
    action,
    data,
    label: label || action,
    queuedAt: new Date().toISOString()
  });
  saveOfflineQueue(queue);
  setSyncBadge("Offline Queued", "warn", `${queue.length} change(s) pending`);
}

async function flushOfflineQueue() {
  if (!navigator.onLine || !state.token) return { flushed: 0, remaining: getOfflineQueue().length };
  const queue = getOfflineQueue();
  if (queue.length === 0) return { flushed: 0, remaining: 0 };

  setSyncBadge(`Syncing (${queue.length})...`, "warn");
  const remaining = [];
  let flushed = 0;

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    try {
      await callGas(item.action, item.data);
      flushed++;
    } catch (err) {
      const msg = String(err?.message || "");
      const isPermanent =
        msg.includes("Student already exists") ||
        msg.includes("already exist") ||
        msg.includes("not found") ||
        msg.includes("Unauthorized");
      if (isPermanent) {
        showToast(`Skipped queued change (${item.label}): ${msg}`);
      } else {
        remaining.push(...queue.slice(i));
        break;
      }
    }
  }
  saveOfflineQueue(remaining);
  if (flushed > 0 && remaining.length === 0) {
    showToast(`Synchronized ${flushed} offline change(s) to Google Sheets.`);
  }
  return { flushed, remaining: remaining.length };
}

function isUserEditing() {
  const modal = document.getElementById("modal-backdrop");
  if (modal && !modal.classList.contains("hidden")) return true;
  if (state.currentView === "attendance") return true;
  const active = document.activeElement;
  const view = document.getElementById("view-content");
  if (active && view && view.contains(active)) {
    const tag = active.tagName;
    if (tag === "TEXTAREA") return true;
    if (tag === "INPUT") {
      const t = (active.type || "text").toLowerCase();
      if (t !== "date" && t !== "button" && t !== "checkbox" && t !== "radio") return true;
    }
  }
  return false;
}

// ---------------- GAS API CLIENT ----------------
// Uses text/plain to prevent CORS OPTIONS preflight failures on Google Apps Script.

async function callGas(action, data = {}, useToken = true) {
  const payload = {
    action,
    token: useToken ? state.token : "",
    deviceId: state.deviceId,
    data
  };
  const res = await fetch(GAS_WEB_APP_URL, {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const json = await res.json();
  if (!json.success) {
    if (json.code === "UNAUTHORIZED" || json.code === "DEVICE_REVOKED") {
      handleForceLogout(json.error || "Session expired. Please sign in again.");
    }
    throw new Error(json.error || "Request failed");
  }
  if (json.revision && Number(json.revision) > state.revision) {
    state.revision = Number(json.revision);
  }
  return json.data !== undefined ? json.data : json;
}

// ---------------- AUTH & BOOTSTRAP ----------------

function saveSession(authData) {
  state.token = authData.token;
  state.userId = authData.userId;
  state.userName = authData.userName;
  sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      token: authData.token,
      userId: authData.userId,
      userName: authData.userName,
      expiresAt: authData.expiresAt
    })
  );
}

function restoreSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed.token || (parsed.expiresAt && Date.now() > parsed.expiresAt)) {
      sessionStorage.removeItem(SESSION_KEY);
      return false;
    }
    state.token = parsed.token;
    state.userId = parsed.userId || "ADM001";
    state.userName = parsed.userName || "GSC Administrator";
    return true;
  } catch {
    return false;
  }
}

function handleForceLogout(reason) {
  stopRealtimePolling();
  sessionStorage.removeItem(SESSION_KEY);
  state.token = "";
  state.userId = "";
  state.userName = "";
  document.getElementById("app-shell").classList.add("hidden");
  document.getElementById("login-view").classList.remove("hidden");
  if (reason) showToast(reason);
}

function getPendingOfflineAttendanceRows() {
  const out = [];
  for (const item of getOfflineQueue()) {
    if (item.action === "saveAttendance" && Array.isArray(item.data?.records)) {
      const defDate = normalizeDateStr(item.data.attendanceDate) || todayStr();
      for (const r of item.data.records) {
        const d = normalizeDateStr(r.attendanceDate || defDate) || defDate;
        out.push({
          AttendanceID: `ATT_${r.studentId}_${d}`,
          AttendanceDate: d,
          StudentID: r.studentId,
          StudentName: r.studentName || "",
          SectionID: r.sectionId || "",
          Status: r.status || "",
          TeacherID: state.userId || "ADM001",
          UpdatedAt: r.updatedAt || item.queuedAt || new Date().toISOString(),
          Remarks: r.remarks || "",
          Version: String(r.version || "999")
        });
      }
    }
  }
  return out;
}

function buildAttendanceFingerprint(list) {
  return dedupeAttendanceList(list)
    .map((a) => `${idKey(a.StudentID)}|${a.AttendanceDate}|${a.Status}|${idKey(a.TeacherID || "")}|${Number(a.Version || 1)}|${a.UpdatedAt || ""}`)
    .sort()
    .join("\n");
}

async function fetchFullAttendanceFromSheet() {
  try {
    const rows = await callGas("getYearlyAttendance", {
      startDate: "2000-01-01",
      endDate: "2099-12-31"
    });
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

function applyCloudSnapshot(snap, isDelta = false, extraAttendance = null) {
  if (!snap) return;
  if (snap.settings) state.settings = snap.settings;
  if (Array.isArray(snap.sections)) state.sections = snap.sections.map(normalizeSectionRecord);
  const delList = Array.isArray(snap.deletedStudentIds) ? snap.deletedStudentIds.map(normalizeId).filter(Boolean) : [];
  if (Array.isArray(snap.students)) {
    for (const s of snap.students) {
      if (isDeletedStatus(s?.Status) && s?.StudentID) delList.push(normalizeId(s.StudentID));
    }
    state.deletedStudentIds = Array.from(new Set(delList));
    const deletedIds = new Set(state.deletedStudentIds.map(idKey));
    state.students = snap.students
      .map(normalizeStudentRecord)
      .filter((s) => !isDeletedStatus(s.Status) && !deletedIds.has(idKey(s.StudentID)));
  } else if (delList.length > 0) {
    state.deletedStudentIds = Array.from(new Set([...(state.deletedStudentIds || []), ...delList]));
  }
  if (Array.isArray(snap.teachers)) state.teachers = snap.teachers;
  if (Array.isArray(snap.studentAssignments)) state.studentAssignments = snap.studentAssignments;
  if (Array.isArray(snap.teacherAssignments)) state.teacherAssignments = snap.teacherAssignments;

  const pendingOffline = getPendingOfflineAttendanceRows();
  if (Array.isArray(extraAttendance) || Array.isArray(snap.attendance)) {
    const cloudCombined = [
      ...(Array.isArray(snap.attendance) ? snap.attendance : []),
      ...(Array.isArray(extraAttendance) ? extraAttendance : [])
    ];
    state.attendance = isDelta
      ? dedupeAttendanceList([...state.attendance, ...cloudCombined, ...pendingOffline])
      : dedupeAttendanceList([...cloudCombined, ...pendingOffline]);
  }
  if (Array.isArray(snap.holidays)) state.holidays = snap.holidays.map(normalizeHolidayRecord);
  if (Array.isArray(snap.notifications)) state.notifications = snap.notifications;
  if (Array.isArray(snap.auditLogs)) state.auditLogs = snap.auditLogs;
  if (snap.revision !== undefined) {
    state.revision = Math.max(state.revision, Number(snap.revision || 0));
  }
  if (snap.checksum) {
    state.checksum = String(snap.checksum);
  }
  state.lastSyncTime = snap.serverTimestamp || snap.lastUpdatedAt || new Date().toISOString();
  state.lastAttFullSyncAt = Date.now();
  normalizeStateCollections();
  recalculateLocalSectionCounts();
  saveWebCache();
}

async function refreshAllData(silent = false, forceFull = false) {
  if (!state.token || state.isSyncing) return;
  if (!navigator.onLine) {
    const qLen = getOfflineQueue().length;
    setSyncBadge("Offline", "warn", qLen > 0 ? `${qLen} change(s) queued` : "Cached data");
    if (!silent) showToast("Device is offline. Showing cached data.");
    return;
  }

  state.isSyncing = true;
  if (!silent) setSyncBadge("Synchronizing...", "warn");

  try {
    await flushOfflineQueue();

    if (silent && !forceFull && state.students.length > 0 && state.revision > 0) {
      const status = await callGas("getSyncStatus", {});
      const remoteRev = Number(status?.revision || 0);
      const remoteChecksum = String(status?.checksum || "");
      const remoteCounts = status?.counts || null;
      const localActiveStu = state.students.filter((s) => isActiveStatus(s.Status)).length;
      const checksumMismatch = remoteChecksum && state.checksum && remoteChecksum !== state.checksum;
      const countsMismatch =
        remoteCounts &&
        (Number(remoteCounts.students) !== localActiveStu ||
          Number(remoteCounts.nonDeletedStudents) !== state.students.length ||
          Number(remoteCounts.attendance) !== state.attendance.length);
      const revChanged = remoteRev > 0 && remoteRev !== state.revision;

      if (!revChanged && !checksumMismatch && !countsMismatch) {
        if (remoteChecksum) state.checksum = remoteChecksum;
        state.lastSyncTime = status.serverTimestamp || state.lastSyncTime || new Date().toISOString();

        // Periodically verify complete Attendance sheet (outside Settings date bounds) every 15s
        const dueAttCheck = !state.lastAttFullSyncAt || Date.now() - state.lastAttFullSyncAt >= 15000;
        if (dueAttCheck) {
          const prevFp = buildAttendanceFingerprint(state.attendance);
          const fullAtt = await fetchFullAttendanceFromSheet();
          state.lastAttFullSyncAt = Date.now();
          if (Array.isArray(fullAtt)) {
            const nextAtt = dedupeAttendanceList([...fullAtt, ...getPendingOfflineAttendanceRows()]);
            const nextFp = buildAttendanceFingerprint(nextAtt);
            if (nextFp !== prevFp) {
              state.attendance = nextAtt;
              saveWebCache();
              setSyncBadge("Cloud Synchronized", "success");
              if (!isUserEditing()) renderCurrentView();
              return;
            }
          }
        }
        setSyncBadge("Cloud Synchronized", "success");
        return;
      }

      setSyncBadge("Syncing changes...", "warn");
      const [deltaRes, fullAttRes] = await Promise.allSettled([
        callGas("getDataChangesSince", {
          since: "",
          forceFull: true,
          deviceId: state.deviceId
        }),
        fetchFullAttendanceFromSheet()
      ]);
      if (deltaRes.status !== "fulfilled") throw deltaRes.reason;
      const deltaSnap = deltaRes.value;
      const fullAtt = fullAttRes.status === "fulfilled" ? fullAttRes.value : null;
      applyCloudSnapshot(deltaSnap, false, fullAtt);
      setSyncBadge("Cloud Synchronized", "success");
      if (!isUserEditing()) renderCurrentView();
      return;
    }

    setSyncBadge("Synchronizing...", "warn");
    const [snapRes, fullAttRes, devRes] = await Promise.allSettled([
      callGas("importInitialData", { deviceId: state.deviceId }),
      fetchFullAttendanceFromSheet(),
      callGas("getDevices", {})
    ]);
    if (snapRes.status !== "fulfilled") throw snapRes.reason;
    const snap = snapRes.value;
    const fullAtt = fullAttRes.status === "fulfilled" ? fullAttRes.value : null;
    if (devRes.status === "fulfilled" && Array.isArray(devRes.value)) {
      state.devices = devRes.value;
    }
    applyCloudSnapshot(snap, false, fullAtt);
    setSyncBadge("Cloud Synchronized", "success");
    if (!isUserEditing() || !silent) renderCurrentView();
    if (!silent) showToast("Live data refreshed from Google Sheets.");
  } catch (err) {
    setSyncBadge("Sync Failed", "danger", "Retrying automatically");
    if (!silent) showToast("Failed to load data: " + err.message);
  } finally {
    state.isSyncing = false;
  }
}

function startRealtimePolling() {
  stopRealtimePolling();
  state.pollTimer = setInterval(() => {
    if (state.token && navigator.onLine && !document.hidden) {
      refreshAllData(true, false);
    }
  }, 5000);
}

function stopRealtimePolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

// ---------------- VALID OOXML (.XLSX) BUILDER ----------------
// Zero external dependencies; builds a valid PKZIP OpenXML Workbook that opens cleanly in Excel & Google Sheets.

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipUint8(files) {
  const enc = new TextEncoder();
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const dataBytes = enc.encode(f.content);
    const crc = crc32(dataBytes);

    const lh = new ArrayBuffer(30);
    const lv = new DataView(lh);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true);      // STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);

    localChunks.push(new Uint8Array(lh), nameBytes, dataBytes);

    const ch = new ArrayBuffer(46);
    const cv = new DataView(ch);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);

    centralChunks.push(new Uint8Array(ch), nameBytes);
    offset += 30 + nameBytes.length + dataBytes.length;
  }

  let cdSize = 0;
  for (const c of centralChunks) cdSize += c.length;

  const eocd = new ArrayBuffer(22);
  const ev = new DataView(eocd);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const all = [...localChunks, ...centralChunks, new Uint8Array(eocd)];
  const totalLen = all.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const a of all) {
    out.set(a, pos);
    pos += a.length;
  }
  return out;
}

function xmlEscape(val) {
  return String(val ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colLetters(idx) {
  let n = idx;
  let s = "";
  while (n >= 0) {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

function downloadExcelXlsx(fileName, sheetTitle, headers, rows) {
  try {
    const safeHeaders = Array.isArray(headers) ? headers : [];
    const safeRows = Array.isArray(rows) ? rows : [];
    const cleanSheet = String(sheetTitle || "Report")
      .replace(/[\\/*?:\[\]]/g, " ")
      .trim()
      .replace(/^'+|'+$/g, "")
      .slice(0, 31) || "Report";

    const colCount = Math.max(safeHeaders.length, ...safeRows.map((r) => (Array.isArray(r) ? r.length : 0)), 1);
    let colsXml = "<cols>";
    for (let c = 0; c < colCount; c++) {
      let maxLen = String(safeHeaders[c] || "").length || 8;
      for (const r of safeRows) {
        if (Array.isArray(r)) maxLen = Math.max(maxLen, String(r[c] ?? "").length);
      }
      const w = Math.min(44, Math.max(10, maxLen + 4));
      colsXml += `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`;
    }
    colsXml += "</cols>";

    const numRx = /^-?(0|[1-9]\d*)(\.\d+)?$/;
    let sheetData = "<sheetData>";
    if (safeHeaders.length > 0) {
      sheetData += `<row r="1">`;
      safeHeaders.forEach((h, ci) => {
        sheetData += `<c r="${colLetters(ci)}1" t="inlineStr" s="1"><is><t xml:space="preserve">${xmlEscape(h)}</t></is></c>`;
      });
      sheetData += `</row>`;
    }
    const startRow = safeHeaders.length > 0 ? 2 : 1;
    safeRows.forEach((r, ri) => {
      const rn = startRow + ri;
      sheetData += `<row r="${rn}">`;
      (Array.isArray(r) ? r : []).forEach((val, ci) => {
        const ref = `${colLetters(ci)}${rn}`;
        const sVal = String(val ?? "").trim();
        if (sVal && numRx.test(sVal) && sVal.length <= 15) {
          sheetData += `<c r="${ref}" t="n" s="0"><v>${sVal}</v></c>`;
        } else {
          sheetData += `<c r="${ref}" t="inlineStr" s="0"><is><t xml:space="preserve">${xmlEscape(val ?? "")}</t></is></c>`;
        }
      });
      sheetData += `</row>`;
    });
    sheetData += "</sheetData>";

  const zipBytes = buildZipUint8([
    {
      name: "[Content_Types].xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`
    },
    {
      name: "_rels/.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
    },
    {
      name: "xl/workbook.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${xmlEscape(cleanSheet)}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`
    },
    {
      name: "xl/styles.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F5C56"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
  </cellXfs>
</styleSheet>`
    },
    {
      name: "xl/worksheets/sheet1.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${colsXml}${sheetData}</worksheet>`
    }
  ]);

    const blob = new Blob([zipBytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
    const safe = String(fileName || "GSC_Report").replace(/[^a-zA-Z0-9._-]/g, "_");
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safe}.xlsx`;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 1000);
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    showToast(`Exported ${safe}.xlsx (${safeRows.length} row(s))`);
  } catch (err) {
    showToast("Export failed: " + (err?.message || "Unable to generate Excel file"));
  }
}

function triggerPrintReport(subtitle) {
  const el = document.getElementById("print-subtitle");
  if (el) el.textContent = subtitle || `Generated on ${todayStr()}`;
  window.print();
}

// ---------------- ANALYTICS & REPORT HELPERS ----------------

function getRosterLookups() {
  const activeSections = state.sections.filter((s) => isActiveStatus(s.Status));
  const secById = new Map(state.sections.map((s) => [idKey(s.SectionID), s]));
  const activeStudents = state.students.filter((s) => isActiveStatus(s.Status));
  const studentById = new Map(activeStudents.map((s) => [idKey(s.StudentID), s]));
  const allStudentById = new Map(state.students.map((s) => [idKey(s.StudentID), s]));
  return { activeSections, secById, activeStudents, studentById, allStudentById };
}

function resolveCanonicalStudent(studentId, fallback = {}, lookups = null) {
  const lk = lookups || getRosterLookups();
  const key = idKey(studentId);
  const st = lk.allStudentById.get(key);
  const sectionId = st?.SectionID || normalizeId(fallback.SectionID || "");
  const sec = lk.secById.get(idKey(sectionId));
  return {
    studentId: st?.StudentID || normalizeId(studentId),
    studentName: st?.StudentName || String(fallback.StudentName || studentId || "").trim(),
    courseName: st?.Course || sec?.CourseName || String(fallback.Course || "").trim(),
    sectionId: sec?.SectionID || sectionId,
    sectionName: sec?.SectionName || sectionId || "",
    mobile: st?.MobileNumber || "",
    isActive: st ? isActiveStatus(st.Status) : false
  };
}

function formatDayWithWeekday(dateStr) {
  const dStr = normalizeDateStr(dateStr);
  if (!dStr) return "";
  try {
    const d = new Date(dStr + "T00:00:00");
    if (isNaN(d.getTime())) return dStr;
    const wk = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
    return `${dStr} (${wk})`;
  } catch {
    return dStr;
  }
}

function shiftDateDays(baseDateStr, deltaDays) {
  const norm = normalizeDateStr(baseDateStr) || todayStr();
  const d = new Date(norm + "T00:00:00");
  d.setDate(d.getDate() + deltaDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatStatusLabel(code) {
  if (code === "P") return "Present";
  if (code === "A") return "Absent";
  if (code === "L") return "Leave";
  if (code === "H") return "Holiday";
  return "Unmarked";
}

function statusPillHtml(code) {
  if (code === "P") return `<span class="pill pill-success">Present</span>`;
  if (code === "A") return `<span class="pill pill-danger">Absent</span>`;
  if (code === "L") return `<span class="pill pill-warn">Leave</span>`;
  if (code === "H") return `<span class="pill pill-info">Holiday</span>`;
  return `<span class="pill">Unmarked</span>`;
}

function computeCourseSectionSummary(dateStr = todayStr()) {
  const normDate = normalizeDateStr(dateStr);
  const lk = getRosterLookups();
  const deletedSet = new Set((state.deletedStudentIds || []).map(idKey));
  const dayRecs = dedupeAttendanceList(state.attendance).filter(
    (a) => a.AttendanceDate === normDate && !deletedSet.has(idKey(a.StudentID))
  );

  return lk.activeSections.map((sec) => {
    const secKey = idKey(sec.SectionID);
    const totalStudents = lk.activeStudents.filter((s) => idKey(s.SectionID) === secKey).length;
    const secRecs = dayRecs.filter((r) => {
      const canonical = resolveCanonicalStudent(r.StudentID, r, lk);
      return idKey(canonical.sectionId || r.SectionID) === secKey;
    });
    const present = secRecs.filter((r) => r.Status === "P").length;
    const absent = secRecs.filter((r) => r.Status === "A").length;
    const leave = secRecs.filter((r) => r.Status === "L").length;
    const marked = present + absent + leave;
    const pct = marked > 0 ? Math.round((present / marked) * 1000) / 10 : 0;
    return {
      sectionId: sec.SectionID,
      courseName: sec.CourseName,
      sectionName: sec.SectionName,
      totalStudents,
      present,
      absent,
      leave,
      pct
    };
  });
}

function buildPresentAbsentList(
  dateStr,
  { statusFilter = "ALL", courseFilter = "", sectionFilter = "", search = "" } = {}
) {
  const normDate = normalizeDateStr(dateStr) || todayStr();
  const lk = getRosterLookups();
  const deletedSet = new Set((state.deletedStudentIds || []).map(idKey));
  const recByStudent = new Map();
  for (const r of dedupeAttendanceList(state.attendance)) {
    if (r.AttendanceDate === normDate && !deletedSet.has(idKey(r.StudentID))) {
      recByStudent.set(idKey(r.StudentID), r);
    }
  }
  const q = normalizeIdentityText(search);
  const secFilterKey = sectionFilter && sectionFilter !== "ALL" ? idKey(sectionFilter) : "";

  const rows = [];
  const seenKeys = new Set();

  for (const st of lk.activeStudents) {
    const stuKey = idKey(st.StudentID);
    seenKeys.add(stuKey);
    const canonical = resolveCanonicalStudent(st.StudentID, {}, lk);
    const rec = recByStudent.get(stuKey);
    const status = rec?.Status || "UNMARKED";
    rows.push({
      studentId: canonical.studentId,
      studentName: canonical.studentName,
      courseName: canonical.courseName,
      sectionId: canonical.sectionId,
      sectionName: canonical.sectionName,
      mobile: canonical.mobile,
      status,
      teacherId: rec?.TeacherID || "",
      remarks: rec?.Remarks || ""
    });
  }

  // Also include any marked attendance record for non-deleted students (including records synced directly from app)
  for (const [stuKey, rec] of recByStudent.entries()) {
    if (seenKeys.has(stuKey)) continue;
    const canonical = resolveCanonicalStudent(rec.StudentID, rec, lk);
    rows.push({
      studentId: canonical.studentId,
      studentName: canonical.studentName,
      courseName: canonical.courseName,
      sectionId: canonical.sectionId,
      sectionName: canonical.sectionName,
      mobile: canonical.mobile,
      status: rec.Status || "UNMARKED",
      teacherId: rec.TeacherID || "",
      remarks: rec.Remarks || ""
    });
  }

  return rows
    .filter((row) => {
      if (courseFilter && normalizeIdentityText(row.courseName) !== normalizeIdentityText(courseFilter)) return false;
      if (secFilterKey && idKey(row.sectionId) !== secFilterKey) return false;
      if (statusFilter === "MARKED") {
        if (row.status === "UNMARKED") return false;
      } else if (statusFilter && statusFilter !== "ALL") {
        if (row.status !== statusFilter) return false;
      }
      if (
        q &&
        !normalizeIdentityText(row.studentName).includes(q) &&
        !normalizeIdentityText(row.studentId).includes(q) &&
        !normalizeIdentityText(row.sectionName).includes(q)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => (a.studentName || "").localeCompare(b.studentName || ""));
}

function exportPresentAbsentXlsx(rows, dateStr, label = "Attendance") {
  const normDate = normalizeDateStr(dateStr) || todayStr();
  const headers = ["Student ID", "Student Name", "Course", "Section Name", "Section ID", "Mobile", "Status", "Teacher ID", "Remarks"];
  const dataRows = rows.map((r) => [
    r.studentId,
    r.studentName,
    r.courseName || "-",
    r.sectionName || "-",
    r.sectionId || "-",
    r.mobile || "-",
    formatStatusLabel(r.status),
    r.teacherId || "-",
    r.remarks || ""
  ]);
  downloadExcelXlsx(`GSC_${label}_${normDate}`, `${label}_${normDate}`, headers, dataRows);
}

function computeRunningMonthAbsentStudents(yearMonth = currentYearMonthStr()) {
  const ymMatch = String(yearMonth || "").match(/^(\d{4}-\d{2})/);
  const ym = ymMatch ? ymMatch[1] : currentYearMonthStr();
  const lk = getRosterLookups();
  const deletedSet = new Set((state.deletedStudentIds || []).map(idKey));

  const byStudent = new Map();
  for (const r of dedupeAttendanceList(state.attendance)) {
    if (!r.AttendanceDate || !r.AttendanceDate.startsWith(ym) || r.Status !== "A") continue;
    const stuKey = idKey(r.StudentID);
    if (deletedSet.has(stuKey)) continue;
    if (!byStudent.has(stuKey)) {
      byStudent.set(stuKey, { sampleRec: r, dates: new Set() });
    }
    byStudent.get(stuKey).dates.add(r.AttendanceDate);
  }

  const rows = [];
  for (const [stuKey, entry] of byStudent.entries()) {
    const absentDates = Array.from(entry.dates).sort();
    if (absentDates.length === 0) continue;
    const canonical = resolveCanonicalStudent(entry.sampleRec.StudentID || stuKey, entry.sampleRec, lk);
    rows.push({
      studentId: canonical.studentId,
      studentName: canonical.studentName,
      mobile: canonical.mobile,
      courseName: canonical.courseName,
      sectionId: canonical.sectionId,
      sectionName: canonical.sectionName,
      daysAbsent: absentDates.length,
      absentDates,
      absentDatesFormatted: absentDates.map(formatDayWithWeekday).join(", ")
    });
  }

  rows.sort((a, b) => b.daysAbsent - a.daysAbsent || (a.studentName || "").localeCompare(b.studentName || ""));
  return {
    yearMonth: ym,
    monthLabel: formatYearMonthName(ym),
    rows
  };
}

function getAvailableDepartments() {
  const seen = new Map();
  for (const t of state.teachers) {
    if (isDeletedStatus(t.Status)) continue;
    const d = String(t.Department ?? "").trim();
    if (d && !seen.has(d.toLowerCase())) seen.set(d.toLowerCase(), d);
  }
  for (const s of state.sections) {
    if (!isActiveStatus(s.Status)) continue;
    const c = String(s.CourseName ?? "").trim();
    if (c && !seen.has(c.toLowerCase())) seen.set(c.toLowerCase(), c);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

function resolveSectionDepartmentsMap() {
  const teacherByKey = new Map();
  for (const t of state.teachers) {
    if (!isDeletedStatus(t.Status)) teacherByKey.set(idKey(t.TeacherID), t);
  }
  const activeTAs = state.teacherAssignments.filter((ta) => isActiveStatus(ta.Status));
  const map = new Map();
  for (const sec of state.sections) {
    if (isDeletedStatus(sec.Status)) continue;
    const sk = idKey(sec.SectionID);
    const seenDepts = new Map();
    for (const ta of activeTAs) {
      if (idKey(ta.SectionID) !== sk) continue;
      const t = teacherByKey.get(idKey(ta.TeacherID));
      const d = String(t?.Department ?? "").trim();
      if (d && !seenDepts.has(d.toLowerCase())) seenDepts.set(d.toLowerCase(), d);
    }
    const assigned = [...seenDepts.values()];
    map.set(sk, assigned.length > 0 ? assigned.join(" / ") : String(sec.CourseName ?? "").trim() || "General");
  }
  return map;
}

function resolveFilteredSectionKeys({ sectionFilter = "ALL", departmentFilter = "ALL", teacherFilter = "ALL" } = {}) {
  const secKey = sectionFilter && sectionFilter !== "ALL" ? idKey(sectionFilter) : "";
  const deptNorm = departmentFilter && departmentFilter !== "ALL" ? String(departmentFilter).trim().toLowerCase() : "";
  const tchKey = teacherFilter && teacherFilter !== "ALL" ? idKey(teacherFilter) : "";
  if (!secKey && !deptNorm && !tchKey) return null;

  const nonDeletedSecs = state.sections.filter((s) => !isDeletedStatus(s.Status));
  let allowed = new Set(nonDeletedSecs.map((s) => idKey(s.SectionID)));
  if (secKey) {
    allowed = new Set(allowed.has(secKey) ? [secKey] : [secKey]);
  }
  const activeTAs = state.teacherAssignments.filter((ta) => isActiveStatus(ta.Status));
  if (tchKey) {
    const tchSecs = new Set(activeTAs.filter((ta) => idKey(ta.TeacherID) === tchKey).map((ta) => idKey(ta.SectionID)));
    allowed = new Set([...allowed].filter((k) => tchSecs.has(k)));
  }
  if (deptNorm) {
    const deptTchKeys = new Set(
      state.teachers
        .filter((t) => !isDeletedStatus(t.Status) && String(t.Department ?? "").trim().toLowerCase() === deptNorm)
        .map((t) => idKey(t.TeacherID))
    );
    const deptSecs = new Set(
      activeTAs.filter((ta) => deptTchKeys.has(idKey(ta.TeacherID))).map((ta) => idKey(ta.SectionID))
    );
    for (const s of nonDeletedSecs) {
      if (String(s.CourseName ?? "").trim().toLowerCase() === deptNorm) {
        deptSecs.add(idKey(s.SectionID));
      }
    }
    allowed = new Set([...allowed].filter((k) => deptSecs.has(k)));
  }
  return allowed;
}

function resolveMarkerDisplayName(teacherId) {
  const cleanId = String(teacherId || "").trim();
  if (!cleanId) return "Unknown";
  const key = idKey(cleanId);
  const matched = state.teachers.find((t) => idKey(t.TeacherID) === key);
  if (matched) {
    const baseName = String(matched.TeacherName || "").trim() || matched.TeacherID;
    return isDeletedStatus(getTeacherStatus(matched)) ? `${baseName} (Deleted)` : baseName;
  }
  return key.startsWith("ADM") || key === "ADMIN" ? `Admin (${cleanId})` : `Teacher (${cleanId})`;
}

function buildAvailableMonthlyMarkers(year, month) {
  const ym = `${year}-${String(month).padStart(2, "0")}`;
  const seen = new Map();
  const active = state.teachers
    .filter((t) => !isDeletedStatus(getTeacherStatus(t)))
    .sort((a, b) => String(a.TeacherName || "").localeCompare(String(b.TeacherName || "")));
  for (const t of active) {
    const tid = String(t.TeacherID || "").trim();
    const k = idKey(tid);
    if (k) {
      const label = String(t.TeacherName || "").trim() || tid;
      seen.set(k, { teacherId: tid, displayName: `${label} (${tid})` });
    }
  }
  const monthMarked = dedupeAttendanceList(state.attendance).filter(
    (a) => (a.AttendanceDate || "").startsWith(ym) && (a.Status === "P" || a.Status === "A" || a.Status === "L")
  );
  for (const a of monthMarked) {
    const rawId = String(a.TeacherID || "").trim();
    const k = idKey(rawId);
    if (k && !seen.has(k)) {
      const nm = resolveMarkerDisplayName(rawId);
      seen.set(k, { teacherId: rawId, displayName: nm.includes(rawId) ? nm : `${nm} (${rawId})` });
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.displayName.localeCompare(b.displayName));
}

function buildMonthlyMatrix(year, month, optsOrSection = "ALL") {
  const opts =
    typeof optsOrSection === "string"
      ? { sectionFilter: optsOrSection }
      : (optsOrSection || {});
  const sectionFilter = opts.sectionFilter || "ALL";
  const departmentFilter = opts.departmentFilter || "ALL";
  const teacherFilter = opts.teacherFilter || "ALL";
  const markedByTeacherId = opts.markedByTeacherId || "ALL";
  const markedBatchesOnly = Boolean(opts.markedBatchesOnly);

  const daysCount = daysInMonth(year, month);
  const ym = `${year}-${String(month).padStart(2, "0")}`;
  const holidaySet = new Set(
    state.holidays.filter((h) => (h.HolidayDate || "").startsWith(ym)).map((h) => h.HolidayDate)
  );
  const markedByKey = markedByTeacherId && markedByTeacherId !== "ALL" ? idKey(markedByTeacherId) : "";
  const monthDeduped = dedupeAttendanceList(state.attendance).filter(
    (a) => (a.AttendanceDate || "").startsWith(ym) && (!markedByKey || idKey(a.TeacherID) === markedByKey)
  );
  const attMap = new Map();
  const markedStudentKeys = new Set();
  const activeStudents = state.students.filter((s) => isActiveStatus(s.Status));
  const stuSecMap = new Map(activeStudents.map((s) => [idKey(s.StudentID), idKey(s.SectionID)]));
  const markedSectionKeys = new Set();

  for (const a of monthDeduped) {
    const stKey = idKey(a.StudentID);
    attMap.set(`${stKey}|${a.AttendanceDate}`, a.Status);
    if (a.Status === "P" || a.Status === "A" || a.Status === "L") {
      markedStudentKeys.add(stKey);
      const sk = stuSecMap.get(stKey) || idKey(a.SectionID);
      if (sk) markedSectionKeys.add(sk);
    }
  }

  const allowedSecKeys = resolveFilteredSectionKeys({
    sectionFilter,
    departmentFilter,
    teacherFilter: markedByKey ? "ALL" : teacherFilter
  });
  const secKeyFilter = sectionFilter && sectionFilter !== "ALL" ? idKey(sectionFilter) : "";
  const tchKeyFilter = !markedByKey && teacherFilter && teacherFilter !== "ALL" ? idKey(teacherFilter) : "";
  const deptNorm = departmentFilter && departmentFilter !== "ALL" ? String(departmentFilter).trim().toLowerCase() : "";

  const students = activeStudents.filter((s) => {
    const stKey = idKey(s.StudentID);
    const sk = idKey(s.SectionID);
    const matchScope = allowedSecKeys
      ? allowedSecKeys.has(sk) ||
        (deptNorm && !secKeyFilter && !tchKeyFilter && String(s.Course ?? "").trim().toLowerCase() === deptNorm)
      : true;
    const matchMarked = !markedBatchesOnly || markedSectionKeys.has(sk) || markedStudentKeys.has(stKey);
    return matchScope && matchMarked;
  });

  const conductedDates = new Set();
  const stuKeySet = new Set(students.map((s) => idKey(s.StudentID)));
  for (const a of monthDeduped) {
    if (stuKeySet.has(idKey(a.StudentID)) && (a.Status === "P" || a.Status === "A" || a.Status === "L")) {
      conductedDates.add(a.AttendanceDate);
    }
  }

  const rows = students.map((st) => {
    const days = {};
    let p = 0, a = 0, l = 0, h = 0;
    for (let d = 1; d <= daysCount; d++) {
      const ds = `${ym}-${String(d).padStart(2, "0")}`;
      const status = attMap.get(`${idKey(st.StudentID)}|${ds}`) || (holidaySet.has(ds) ? "H" : "");
      days[d] = status;
      if (status === "P") p++;
      else if (status === "A") a++;
      else if (status === "L") l++;
      else if (status === "H") h++;
    }
    // Unmarked and holiday days NEVER count toward working days, absences, presents, or percentage
    const working = p + a + l;
    const pct = working > 0 ? Math.round((p / working) * 1000) / 10 : 0;
    return {
      studentId: st.StudentID,
      studentName: st.StudentName,
      course: st.Course,
      sectionId: st.SectionID,
      days,
      working,
      present: p,
      absent: a,
      leave: l,
      holiday: h,
      pct
    };
  });
  return { daysCount, rows, markedDaysCount: conductedDates.size };
}

function buildBatchMonthlySummary(year, month, { sectionFilter = "ALL", departmentFilter = "ALL", teacherFilter = "ALL", markedOnly = false, markedByTeacherId = "ALL" } = {}) {
  const ym = `${year}-${String(month).padStart(2, "0")}`;
  const markedByKey = markedByTeacherId && markedByTeacherId !== "ALL" ? idKey(markedByTeacherId) : "";
  const allowedKeys = resolveFilteredSectionKeys({
    sectionFilter,
    departmentFilter,
    teacherFilter: markedByKey ? "ALL" : teacherFilter
  });
  const deptMap = resolveSectionDepartmentsMap();
  const teacherById = new Map(
    state.teachers.filter((t) => !isDeletedStatus(getTeacherStatus(t))).map((t) => [idKey(t.TeacherID), t])
  );
  const activeTAs = state.teacherAssignments.filter((ta) => isActiveStatus(ta.Status));
  const activeStudents = state.students.filter((s) => isActiveStatus(s.Status));
  const stuById = new Map(activeStudents.map((s) => [idKey(s.StudentID), s]));
  const monthMarked = dedupeAttendanceList(state.attendance).filter(
    (r) =>
      (r.AttendanceDate || "").startsWith(ym) &&
      (r.Status === "P" || r.Status === "A" || r.Status === "L") &&
      stuById.has(idKey(r.StudentID)) &&
      (!markedByKey || idKey(r.TeacherID) === markedByKey)
  );

  const out = [];
  for (const sec of state.sections) {
    if (!isActiveStatus(sec.Status)) continue;
    const sk = idKey(sec.SectionID);
    if (allowedKeys && !allowedKeys.has(sk)) continue;
    const secStuCount = activeStudents.filter((st) => idKey(st.SectionID) === sk).length;
    const recs = monthMarked.filter((r) => {
      const st = stuById.get(idKey(r.StudentID));
      return idKey((st && st.SectionID) || r.SectionID) === sk;
    });
    const markedDays = new Set(recs.map((r) => r.AttendanceDate)).size;
    if (markedOnly && markedDays === 0) continue;
    let p = 0, a = 0, l = 0;
    for (const r of recs) {
      if (r.Status === "P") p++;
      else if (r.Status === "A") a++;
      else if (r.Status === "L") l++;
    }
    const working = p + a + l;
    const pct = working > 0 ? Math.round((p / working) * 1000) / 10 : 0;

    const actualMarkers = [...new Set(recs.map((r) => resolveMarkerDisplayName(r.TeacherID)).filter((nm) => nm && nm !== "Unknown"))];
    const assignedNames = [...new Set(
      activeTAs
        .filter((ta) => idKey(ta.SectionID) === sk)
        .map((ta) => String(teacherById.get(idKey(ta.TeacherID))?.TeacherName ?? "").trim())
        .filter(Boolean)
    )];
    const tNames = (actualMarkers.length > 0 ? actualMarkers : assignedNames).join(", ") || "-";

    const byDate = new Map();
    for (const r of recs) {
      if (!byDate.has(r.AttendanceDate)) byDate.set(r.AttendanceDate, new Set());
      byDate.get(r.AttendanceDate).add(resolveMarkerDisplayName(r.TeacherID));
    }
    const dateTeacherLog = [...byDate.entries()]
      .sort(([d1], [d2]) => d1.localeCompare(d2))
      .map(([dt, nmSet]) => {
        const dayPart = String(dt).split("-").pop() || dt;
        return `${dayPart}: ${[...nmSet].join("/")}`;
      })
      .join(" • ");

    out.push({
      sectionId: sec.SectionID,
      courseName: sec.CourseName,
      sectionName: sec.SectionName,
      department: deptMap.get(sk) || sec.CourseName || "General",
      teacherNames: tNames,
      dateTeacherLog,
      totalStudents: secStuCount,
      markedDays,
      working,
      present: p,
      absent: a,
      leave: l,
      pct
    });
  }
  return out.sort((a, b) => a.courseName.localeCompare(b.courseName) || a.sectionName.localeCompare(b.sectionName));
}

function buildMonthlyTeacherClassroomLogs(year, month, { sectionFilter = "ALL", markedByTeacherId = "ALL" } = {}) {
  const ym = `${year}-${String(month).padStart(2, "0")}`;
  const secFilterKey = sectionFilter && sectionFilter !== "ALL" ? idKey(sectionFilter) : "";
  const markedByKey = markedByTeacherId && markedByTeacherId !== "ALL" ? idKey(markedByTeacherId) : "";
  const secById = new Map(state.sections.map((s) => [idKey(s.SectionID), s]));
  const activeStudents = state.students.filter((s) => isActiveStatus(s.Status));
  const stuById = new Map(activeStudents.map((s) => [idKey(s.StudentID), s]));

  const monthMarked = dedupeAttendanceList(state.attendance).filter(
    (r) =>
      (r.AttendanceDate || "").startsWith(ym) &&
      (r.Status === "P" || r.Status === "A" || r.Status === "L") &&
      stuById.has(idKey(r.StudentID)) &&
      (!markedByKey || idKey(r.TeacherID) === markedByKey)
  );

  const grouped = new Map();
  for (const r of monthMarked) {
    const st = stuById.get(idKey(r.StudentID));
    const canonicalSecId = (st && st.SectionID) || r.SectionID || "";
    const sk = idKey(canonicalSecId);
    if (secFilterKey && sk !== secFilterKey) continue;
    const rawTid = String(r.TeacherID || "").trim() || "UNKNOWN";
    const tKey = idKey(rawTid) || "UNKNOWN";
    const gk = `${r.AttendanceDate}|${sk}|${tKey}`;
    if (!grouped.has(gk)) grouped.set(gk, { date: r.AttendanceDate, secKey: sk, rawSecId: canonicalSecId, rawTid, recs: [] });
    grouped.get(gk).recs.push(r);
  }

  const out = [];
  for (const g of grouped.values()) {
    const sec = secById.get(g.secKey);
    let p = 0, a = 0, l = 0;
    for (const r of g.recs) {
      if (r.Status === "P") p++;
      else if (r.Status === "A") a++;
      else if (r.Status === "L") l++;
    }
    const marked = p + a + l;
    const pct = marked > 0 ? Math.round((p / marked) * 1000) / 10 : 0;
    const dayNum = parseInt(String(g.date).split("-").pop() || "0", 10) || 0;
    const firstStu = stuById.get(idKey(g.recs[0].StudentID));
    out.push({
      date: g.date,
      dayOfMonth: dayNum,
      sectionId: sec?.SectionID || g.rawSecId,
      courseName: sec?.CourseName || firstStu?.Course || "",
      sectionName: sec?.SectionName || g.rawSecId,
      teacherId: g.rawTid,
      teacherName: resolveMarkerDisplayName(g.rawTid),
      markedStudents: marked,
      presentCount: p,
      absentCount: a,
      leaveCount: l,
      pct
    });
  }
  return out.sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      a.courseName.localeCompare(b.courseName) ||
      a.sectionName.localeCompare(b.sectionName) ||
      a.teacherName.localeCompare(b.teacherName)
  );
}

function buildPeriodTeacherDeptSummary(startDate, endDate, { departmentFilter = "ALL", teacherFilter = "ALL" } = {}) {
  const normStart = normalizeDateStr(startDate);
  const normEnd = normalizeDateStr(endDate);
  const deptNorm = departmentFilter && departmentFilter !== "ALL" ? String(departmentFilter).trim().toLowerCase() : "";
  const tchKeyFilter = teacherFilter && teacherFilter !== "ALL" ? idKey(teacherFilter) : "";

  const activeSections = state.sections.filter((s) => isActiveStatus(s.Status));
  const secById = new Map(activeSections.map((s) => [idKey(s.SectionID), s]));
  const activeTAs = state.teacherAssignments.filter((ta) => isActiveStatus(ta.Status));
  const activeStudents = state.students.filter((s) => isActiveStatus(s.Status));
  const stuById = new Map(activeStudents.map((s) => [idKey(s.StudentID), s]));

  const markedInRange = dedupeAttendanceList(state.attendance).filter(
    (r) =>
      (!normStart || r.AttendanceDate >= normStart) &&
      (!normEnd || r.AttendanceDate <= normEnd) &&
      (r.Status === "P" || r.Status === "A" || r.Status === "L") &&
      stuById.has(idKey(r.StudentID))
  );

  const out = [];
  for (const t of state.teachers) {
    if (isDeletedStatus(t.Status)) continue;
    const tk = idKey(t.TeacherID);
    if (tchKeyFilter && tk !== tchKeyFilter) continue;
    const assignedSecs = [];
    const seenSec = new Set();
    for (const ta of activeTAs) {
      if (idKey(ta.TeacherID) !== tk) continue;
      const sk = idKey(ta.SectionID);
      const secObj = secById.get(sk);
      if (secObj && !seenSec.has(sk)) {
        seenSec.add(sk);
        assignedSecs.push(secObj);
      }
    }
    const resolvedDept =
      String(t.Department ?? "").trim() ||
      assignedSecs.map((s) => String(s.CourseName ?? "").trim()).find(Boolean) ||
      "General";

    if (deptNorm) {
      const matchDept =
        String(t.Department ?? "").trim().toLowerCase() === deptNorm ||
        assignedSecs.some((s) => String(s.CourseName ?? "").trim().toLowerCase() === deptNorm);
      if (!matchDept) continue;
    }

    const stuCount = activeStudents.filter((s) => seenSec.has(idKey(s.SectionID))).length;
    const recs =
      seenSec.size > 0
        ? markedInRange.filter((r) => {
            const st = stuById.get(idKey(r.StudentID));
            return seenSec.has(idKey((st && st.SectionID) || r.SectionID));
          })
        : markedInRange.filter((r) => idKey(r.TeacherID) === tk);

    const markedDays = new Set(recs.map((r) => r.AttendanceDate)).size;
    let p = 0, a = 0, l = 0;
    for (const r of recs) {
      if (r.Status === "P") p++;
      else if (r.Status === "A") a++;
      else if (r.Status === "L") l++;
    }
    const working = p + a + l;
    const pct = working > 0 ? Math.round((p / working) * 1000) / 10 : 0;
    out.push({
      teacherId: t.TeacherID,
      teacherName: t.TeacherName,
      department: resolvedDept,
      sectionNames: assignedSecs.map((s) => `${s.CourseName}-${s.SectionName}`).join(", ") || "-",
      sectionCount: assignedSecs.length,
      totalStudents: stuCount,
      markedDays,
      working,
      present: p,
      absent: a,
      leave: l,
      pct
    });
  }
  return out.sort((a, b) => a.department.localeCompare(b.department) || b.pct - a.pct || a.teacherName.localeCompare(b.teacherName));
}

function buildPeriodDepartmentSummary(startDate, endDate, { departmentFilter = "ALL" } = {}) {
  const normStart = normalizeDateStr(startDate);
  const normEnd = normalizeDateStr(endDate);
  const deptNormFilter = departmentFilter && departmentFilter !== "ALL" ? String(departmentFilter).trim().toLowerCase() : "";

  const activeSections = state.sections.filter((s) => isActiveStatus(s.Status));
  const activeTeachers = state.teachers.filter((t) => !isDeletedStatus(t.Status));
  const activeTAs = state.teacherAssignments.filter((ta) => isActiveStatus(ta.Status));
  const activeStudents = state.students.filter((s) => isActiveStatus(s.Status));
  const stuById = new Map(activeStudents.map((s) => [idKey(s.StudentID), s]));
  const secDeptMap = resolveSectionDepartmentsMap();

  const markedInRange = dedupeAttendanceList(state.attendance).filter(
    (r) =>
      (!normStart || r.AttendanceDate >= normStart) &&
      (!normEnd || r.AttendanceDate <= normEnd) &&
      (r.Status === "P" || r.Status === "A" || r.Status === "L") &&
      stuById.has(idKey(r.StudentID))
  );

  const deptNames = getAvailableDepartments().filter(
    (d) => !deptNormFilter || d.toLowerCase() === deptNormFilter
  );
  const targets = deptNames.length > 0 ? deptNames : (deptNormFilter ? [departmentFilter] : ["General"]);

  return targets
    .map((dept) => {
      const dLower = dept.toLowerCase();
      const deptTchKeys = new Set(
        activeTeachers.filter((t) => String(t.Department ?? "").trim().toLowerCase() === dLower).map((t) => idKey(t.TeacherID))
      );
      const deptSecKeys = new Set();
      for (const sec of activeSections) {
        const sk = idKey(sec.SectionID);
        if (
          String(sec.CourseName ?? "").trim().toLowerCase() === dLower ||
          String(secDeptMap.get(sk) ?? "").toLowerCase().split("/").some((p) => p.trim() === dLower)
        ) {
          deptSecKeys.add(sk);
        }
      }
      for (const ta of activeTAs) {
        if (deptTchKeys.has(idKey(ta.TeacherID))) deptSecKeys.add(idKey(ta.SectionID));
      }
      const deptStudents = activeStudents.filter(
        (s) => deptSecKeys.has(idKey(s.SectionID)) || String(s.Course ?? "").trim().toLowerCase() === dLower
      );
      const deptStuKeys = new Set(deptStudents.map((s) => idKey(s.StudentID)));
      const recs = markedInRange.filter((r) => deptStuKeys.has(idKey(r.StudentID)));
      const markedDays = new Set(recs.map((r) => r.AttendanceDate)).size;
      let p = 0, a = 0, l = 0;
      for (const r of recs) {
        if (r.Status === "P") p++;
        else if (r.Status === "A") a++;
        else if (r.Status === "L") l++;
      }
      const working = p + a + l;
      const pct = working > 0 ? Math.round((p / working) * 1000) / 10 : 0;
      return {
        department: dept,
        teachersCount: deptTchKeys.size,
        sectionsCount: deptSecKeys.size,
        studentsCount: deptStudents.length,
        markedDays,
        working,
        present: p,
        absent: a,
        leave: l,
        pct
      };
    })
    .filter((row) => deptNormFilter || row.studentsCount > 0 || row.sectionsCount > 0 || row.teachersCount > 0)
    .sort((a, b) => b.pct - a.pct || a.department.localeCompare(b.department));
}

// ---------------- MODAL ----------------

function openModal(title, htmlContent, onMount, wide = false) {
  document.getElementById("modal-title").textContent = title;
  const card = document.querySelector("#modal-backdrop .modal-card");
  if (card) card.classList.toggle("modal-wide", Boolean(wide));
  document.getElementById("modal-body").innerHTML = htmlContent;
  document.getElementById("modal-backdrop").classList.remove("hidden");
  if (onMount) onMount();
}

function closeModal() {
  document.getElementById("modal-backdrop").classList.add("hidden");
  const card = document.querySelector("#modal-backdrop .modal-card");
  if (card) card.classList.remove("modal-wide");
  document.getElementById("modal-body").innerHTML = "";
}

function openAttendanceStatusModal(initialOpts = {}) {
  let filterDate = normalizeDateStr(initialOpts.date) || todayStr();
  let statusFilter = initialOpts.statusFilter || "ALL";
  let courseFilter = initialOpts.courseFilter || "";
  let sectionFilter = initialOpts.sectionFilter || "";
  let search = "";

  const activeSections = state.sections.filter((s) => isActiveStatus(s.Status));
  const courses = [...new Set(activeSections.map((s) => s.CourseName).filter(Boolean))].sort();
  let lastRenderedRows = [];

  const renderResults = () => {
    const allForFilters = buildPresentAbsentList(filterDate, {
      statusFilter: "ALL",
      courseFilter,
      sectionFilter,
      search
    });
    const rows =
      statusFilter === "ALL"
        ? allForFilters
        : allForFilters.filter((r) => (statusFilter === "MARKED" ? r.status !== "UNMARKED" : r.status === statusFilter));
    lastRenderedRows = rows;

    const pCnt = allForFilters.filter((r) => r.status === "P").length;
    const aCnt = allForFilters.filter((r) => r.status === "A").length;
    const lCnt = allForFilters.filter((r) => r.status === "L").length;
    const uCnt = allForFilters.filter((r) => r.status === "UNMARKED").length;

    const host = document.getElementById("att-modal-results");
    const countEl = document.getElementById("att-modal-count");
    if (countEl) {
      countEl.innerHTML = `<span class="pill pill-info">${rows.length} shown</span> <span class="pill pill-success">Present: ${pCnt}</span> <span class="pill pill-danger">Absent: ${aCnt}</span> <span class="pill pill-warn">Leave: ${lCnt}</span> <span class="pill">Unmarked: ${uCnt}</span>`;
    }
    if (!host) return;
    if (rows.length === 0) {
      host.innerHTML = `<p class="card-sub">No students match the selected filters for ${esc(filterDate)}.</p>`;
      return;
    }
    host.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Student</th><th>Course</th><th>Section</th><th>Status</th><th>Remarks</th></tr></thead>
          <tbody>
            ${rows
              .map(
                (r) => `<tr>
                <td><strong>${esc(r.studentName)}</strong><br/><small>${esc(r.studentId)}</small></td>
                <td>${esc(r.courseName || "-")}</td>
                <td>${esc(r.sectionName)} (${esc(r.sectionId)})</td>
                <td>${statusPillHtml(r.status)}</td>
                <td>${esc(r.remarks || "-")}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  };

  openModal(
    "Student Present & Absent List",
    `<div class="form-stack">
      <div class="card-header" style="margin-bottom:0;">
        <div class="chip-row" id="att-modal-chips">
          ${[
            ["ALL", "All"],
            ["P", "Present"],
            ["A", "Absent"],
            ["L", "Leave"],
            ["UNMARKED", "Unmarked"]
          ]
            .map(
              ([k, lbl]) =>
                `<button type="button" class="chip ${statusFilter === k ? "active" : ""}" data-st="${k}">${lbl}</button>`
            )
            .join("")}
        </div>
        <div class="toolbar">
          <button type="button" id="att-modal-xlsx" class="btn-primary">Export Excel (.xlsx)</button>
          <button type="button" id="att-modal-print" class="btn-secondary">Print / PDF</button>
        </div>
      </div>
      <div class="form-grid">
        <div class="field-group"><label>Date</label><input type="date" id="att-m-date" value="${esc(filterDate)}" /></div>
        <div class="field-group">
          <label>Course</label>
          <select id="att-m-course">
            <option value="">All Courses</option>
            ${courses.map((c) => `<option value="${esc(c)}" ${courseFilter === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
          </select>
        </div>
        <div class="field-group">
          <label>Section</label>
          <select id="att-m-sec">
            <option value="">All Sections</option>
            ${activeSections
              .map(
                (s) =>
                  `<option value="${esc(s.SectionID)}" ${idKey(sectionFilter) === idKey(s.SectionID) ? "selected" : ""}>${esc(s.CourseName)} - ${esc(s.SectionName)}</option>`
              )
              .join("")}
          </select>
        </div>
      </div>
      <div class="field-group">
        <input type="text" id="att-m-search" placeholder="Search student name, ID, or section..." />
      </div>
      <div class="summary-strip" id="att-modal-count"></div>
      <div id="att-modal-results"></div>
    </div>`,
    () => {
      renderResults();
      document.querySelectorAll("#att-modal-chips .chip").forEach((btn) => {
        btn.addEventListener("click", () => {
          statusFilter = btn.dataset.st;
          document.querySelectorAll("#att-modal-chips .chip").forEach((c) =>
            c.classList.toggle("active", c.dataset.st === statusFilter)
          );
          renderResults();
        });
      });
      document.getElementById("att-m-date").addEventListener("change", (e) => {
        filterDate = normalizeDateStr(e.target.value) || todayStr();
        renderResults();
      });
      document.getElementById("att-m-course").addEventListener("change", (e) => {
        courseFilter = e.target.value;
        renderResults();
      });
      document.getElementById("att-m-sec").addEventListener("change", (e) => {
        sectionFilter = e.target.value;
        renderResults();
      });
      document.getElementById("att-m-search").addEventListener("input", (e) => {
        search = e.target.value;
        renderResults();
      });
      document.getElementById("att-modal-xlsx").addEventListener("click", () => {
        const label = statusFilter === "ALL" ? "Present_Absent" : formatStatusLabel(statusFilter);
        exportPresentAbsentXlsx(lastRenderedRows, filterDate, label);
      });
      document.getElementById("att-modal-print").addEventListener("click", () => {
        triggerPrintReport(`Student Attendance List (${formatStatusLabel(statusFilter)}) — ${filterDate}`);
      });
    },
    true
  );
}

// ---------------- VIEWS ----------------

function navigateTo(view) {
  const safeView = view === "alerts" ? "dashboard" : view;
  state.currentView = safeView;
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === safeView);
  });
  document.getElementById("sidebar").classList.remove("open");
  renderCurrentView();
}

function renderCurrentView() {
  const container = document.getElementById("view-content");
  const titleEl = document.getElementById("topbar-title");
  const subEl = document.getElementById("topbar-subtitle");

  const titles = {
    dashboard: ["Institutional Dashboard", `Govardhan Skill Centre • ${todayStr()}`],
    students: ["Manage Students", "Student Directory, CSV Import & XLSX Export"],
    teachers: ["Manage Teachers", "Faculty Accounts, Assigned Sections & Passwords"],
    courses: ["Courses & Sections", "Academic Batches & Enrollment Counts"],
    assignments: ["Section Assignments", "Assign Sections to Active Teachers"],
    attendance: ["Daily Attendance", "Course-First Attendance Marking & Duplicate-Free Correction"],
    audit: ["Audit Logs", "Immutable Attendance Correction History"],
    "daily-report": ["Daily Attendance Report", "Date-Wise Attendance Breakdown"],
    "monthly-report": ["Monthly Attendance Report", "January – December Attendance Matrix"],
    "yearly-report": ["Yearly & Analytics Reports", "Annual Summary, Low Attendance & Monthly Comparison"],
    devices: ["Device Management", "Registered Android Terminals & Web Browsers"],
    passwords: ["Password Management", "Synchronized Admin & Teacher Credentials"],
    database: ["Database, Holidays & Settings", "12-Sheet Maintenance, Holidays & Backups"],
    "girls-meal": ["GSC Girls Meal", "Govardhan Skill Centre • Meal Manager"]
  };

  const [t, s] = titles[state.currentView] || titles.dashboard;
  titleEl.textContent = t;
  subEl.textContent = s;

  switch (state.currentView) {
    case "dashboard": renderDashboard(container); break;
    case "students": renderStudents(container); break;
    case "teachers": renderTeachers(container); break;
    case "courses": renderCourses(container); break;
    case "assignments": renderAssignments(container); break;
    case "attendance": renderAttendance(container); break;
    case "audit": renderAuditLogs(container); break;
    case "daily-report": renderDailyReport(container); break;
    case "monthly-report": renderMonthlyReport(container); break;
    case "yearly-report": renderYearlyReports(container); break;
    case "devices": renderDevices(container); break;
    case "passwords": renderPasswords(container); break;
    case "database": renderDatabase(container); break;
    case "girls-meal": renderGirlsMeal(container); break;
    default: renderDashboard(container);
  }
}

function renderGirlsMeal(el) {
  if (el.querySelector("#girls-meal-iframe")) return;
  el.innerHTML = `
    <iframe
      id="girls-meal-iframe"
      src="https://govardhanskillcentre.github.io/Meal_Manger/"
      title="GSC Girls Meal"
      style="width:100%; height:calc(100vh - 120px); min-height:640px; border:1px solid var(--border); border-radius:var(--radius); background:#ffffff; display:block;"
      allowfullscreen
    ></iframe>
  `;
}

// 1. DASHBOARD
let runningMonthYm = currentYearMonthStr();
let runningMonthAuto = true;
let runningMonthSection = "ALL";
let runningMonthSearch = "";

function buildSectionSelectOptions(selectedId) {
  const activeSections = state.sections.filter((s) => isActiveStatus(s.Status));
  return activeSections
    .map(
      (s) =>
        `<option value="${esc(s.SectionID)}" ${idKey(selectedId) === idKey(s.SectionID) ? "selected" : ""}>${esc(s.CourseName)} - ${esc(s.SectionName)} (${esc(s.SectionID)})</option>`
    )
    .join("");
}

function getFilteredRunningMonthAbsent() {
  if (runningMonthAuto) {
    runningMonthYm = currentYearMonthStr();
  }
  const { yearMonth, monthLabel, rows } = computeRunningMonthAbsentStudents(runningMonthYm);
  const q = normalizeIdentityText(runningMonthSearch);
  const secKey = runningMonthSection && runningMonthSection !== "ALL" ? idKey(runningMonthSection) : "";
  const filtered = rows.filter((r) => {
    if (secKey && idKey(r.sectionId) !== secKey) return false;
    if (
      q &&
      !normalizeIdentityText(r.studentName).includes(q) &&
      !normalizeIdentityText(r.studentId).includes(q) &&
      !normalizeIdentityText(r.sectionName).includes(q)
    ) {
      return false;
    }
    return true;
  });
  return { yearMonth, monthLabel, rows: filtered, totalMonthRows: rows.length };
}

function renderRunningMonthAbsentCardHtml() {
  const curYm = currentYearMonthStr();
  const { yearMonth, monthLabel, rows } = getFilteredRunningMonthAbsent();
  const [yrStr, moStr] = yearMonth.split("-");
  const selYear = parseInt(yrStr, 10) || new Date().getFullYear();
  const selMonth = parseInt(moStr, 10) || new Date().getMonth() + 1;
  const isCurrent = yearMonth === curYm;

  return `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Running Month Absent Student List — ${esc(monthLabel)} (${rows.length})</h2>
          <p class="card-sub">${isCurrent ? "Live running month (auto-updates monthly)" : `Viewing ${esc(monthLabel)}`} &bull; Shows Student Name, Section Name, Total Days &amp; Absent Dates</p>
        </div>
        <div class="toolbar no-print">
          ${!isCurrent ? `<button type="button" id="rm-current-btn" class="btn-secondary">Current Month (${esc(formatYearMonthName(curYm))})</button>` : ""}
          <button type="button" id="rm-xlsx-btn" class="btn-primary">Export Excel (.xlsx)</button>
          <button type="button" id="rm-print-btn" class="btn-secondary">Print / PDF</button>
        </div>
      </div>

      <div class="filter-bar no-print">
        <div class="field-group">
          <label>Month (January – December)</label>
          <select id="rm-month-sel">
            ${MONTH_NAMES.map((name, idx) => `<option value="${idx + 1}" ${selMonth === idx + 1 ? "selected" : ""}>${name}</option>`).join("")}
          </select>
        </div>
        <div class="field-group">
          <label>Year</label>
          <input type="number" id="rm-year-input" min="2020" max="2099" value="${selYear}" />
        </div>
        <div class="field-group">
          <label>Section</label>
          <select id="rm-sec-filter">
            <option value="ALL">All Sections</option>
            ${buildSectionSelectOptions(runningMonthSection)}
          </select>
        </div>
        <div class="field-group">
          <label>Search Student</label>
          <input type="text" id="rm-search-input" value="${esc(runningMonthSearch)}" placeholder="Student name or ID..." />
        </div>
      </div>

      ${
        rows.length === 0
          ? `<p class="card-sub">No absent students recorded for ${esc(monthLabel)}${runningMonthSection !== "ALL" ? " in the selected section" : ""}.</p>`
          : `<div class="table-wrap"><table>
              <thead><tr><th>Student Name</th><th>Section</th><th>Days Absent</th><th>Absent Date(s)</th></tr></thead>
              <tbody>
                ${rows
                  .map(
                    (r) => `<tr>
                    <td><strong>${esc(r.studentName)}</strong><br/><small>${esc(r.studentId)}${r.mobile ? ` &bull; ${esc(r.mobile)}` : ""}</small></td>
                    <td>${esc(r.sectionName || "-")}<br/><small>${esc(r.courseName || "-")}${r.sectionId ? ` (${esc(r.sectionId)})` : ""}</small></td>
                    <td><span class="pill pill-danger">${r.daysAbsent} day${r.daysAbsent > 1 ? "s" : ""}</span></td>
                    <td class="wrap-cell">
                      <div class="absent-day-badges">
                        ${r.absentDates.map((d) => `<span class="day-badge">${esc(formatDayWithWeekday(d))}</span>`).join("")}
                      </div>
                    </td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table></div>`
      }
    </section>
  `;
}

function bindRunningMonthAbsentCardEvents(rerenderFn) {
  const applyYm = (y, m) => {
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    runningMonthYm = ym;
    runningMonthAuto = ym === currentYearMonthStr();
    rerenderFn();
  };
  document.getElementById("rm-month-sel")?.addEventListener("change", (e) => {
    const [yrStr] = runningMonthYm.split("-");
    const y = parseInt(yrStr, 10) || new Date().getFullYear();
    const m = parseInt(e.target.value, 10) || 1;
    applyYm(y, m);
  });
  document.getElementById("rm-year-input")?.addEventListener("change", (e) => {
    const y = parseInt(e.target.value, 10);
    if (y >= 2020 && y <= 2099) {
      const [, moStr] = runningMonthYm.split("-");
      const m = parseInt(moStr, 10) || new Date().getMonth() + 1;
      applyYm(y, m);
    }
  });
  document.getElementById("rm-current-btn")?.addEventListener("click", () => {
    runningMonthAuto = true;
    runningMonthYm = currentYearMonthStr();
    rerenderFn();
  });
  document.getElementById("rm-sec-filter")?.addEventListener("change", (e) => {
    runningMonthSection = e.target.value;
    rerenderFn();
  });
  document.getElementById("rm-search-input")?.addEventListener("input", (e) => {
    runningMonthSearch = e.target.value;
    rerenderFn();
  });
  document.getElementById("rm-xlsx-btn")?.addEventListener("click", () => {
    const { yearMonth, monthLabel, rows } = getFilteredRunningMonthAbsent();
    const headers = ["Student ID", "Student Name", "Mobile", "Course", "Section Name", "Section ID", "Month", "Days Absent", "Absent Dates"];
    const dataRows = rows.map((r) => [
      r.studentId,
      r.studentName,
      r.mobile || "-",
      r.courseName || "-",
      r.sectionName || "-",
      r.sectionId || "-",
      monthLabel,
      String(r.daysAbsent),
      r.absentDatesFormatted
    ]);
    downloadExcelXlsx(`Monthly_Absent_${monthLabel.replace(/\s+/g, "_")}`, `Absent_${yearMonth}`, headers, dataRows);
  });
  document.getElementById("rm-print-btn")?.addEventListener("click", () => {
    const { monthLabel } = getFilteredRunningMonthAbsent();
    triggerPrintReport(`Running Month Absent Student List — ${monthLabel}`);
  });
}

function renderDashboard(el) {
  const today = todayStr();
  if (runningMonthAuto) runningMonthYm = currentYearMonthStr();

  const activeStudentsList = state.students.filter((s) => isActiveStatus(s.Status));
  const activeStudents = activeStudentsList.length;
  const activeTeachers = state.teachers.filter((t) => getTeacherStatus(t) === "ACTIVE").length;
  const activeSections = state.sections.filter((s) => isActiveStatus(s.Status));
  const totalCourses = new Set(activeSections.map((s) => s.CourseName)).size;

  const todayAllRoster = buildPresentAbsentList(today, { statusFilter: "ALL" });
  const p = todayAllRoster.filter((r) => r.status === "P").length;
  const a = todayAllRoster.filter((r) => r.status === "A").length;
  const l = todayAllRoster.filter((r) => r.status === "L").length;
  const marked = p + a + l;
  const pct = marked > 0 ? Math.round((p / marked) * 1000) / 10 : 0;

  const sectionSummary = computeCourseSectionSummary(today);

  el.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card" data-go="students"><div class="kpi-label">Active Students</div><div class="kpi-value">${activeStudents}</div></div>
      <div class="kpi-card info" data-go="teachers"><div class="kpi-label">Active Teachers</div><div class="kpi-value">${activeTeachers}</div></div>
      <div class="kpi-card" data-go="courses"><div class="kpi-label">Total Courses</div><div class="kpi-value">${totalCourses}</div></div>
      <div class="kpi-card info" data-go="courses"><div class="kpi-label">Active Sections</div><div class="kpi-value">${activeSections.length}</div></div>
      <div class="kpi-card success" id="kpi-present-card"><div class="kpi-label">Present Today</div><div class="kpi-value">${p}</div><div class="kpi-sub">Click to view &amp; export</div></div>
      <div class="kpi-card danger" id="kpi-absent-card"><div class="kpi-label">Absent Today</div><div class="kpi-value">${a}</div><div class="kpi-sub">Click to view &amp; export</div></div>
      <div class="kpi-card warn" id="kpi-leave-card"><div class="kpi-label">Leave Today</div><div class="kpi-value">${l}</div><div class="kpi-sub">Click to view &amp; export</div></div>
      <div class="kpi-card" data-go="monthly-report"><div class="kpi-label">Today Attendance %</div><div class="kpi-value">${pct}%</div></div>
    </div>

    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Course &amp; Section Attendance Summary (${today})</h2>
          <p class="card-sub">Click any row, Present, or Absent count to inspect and export filtered students.</p>
        </div>
        <div class="toolbar no-print">
          <button type="button" id="dash-view-present-btn" class="btn-secondary">Present List (${p})</button>
          <button type="button" id="dash-view-absent-btn" class="btn-secondary">Absent List (${a})</button>
          <button type="button" class="btn-primary" data-go="attendance">Mark Attendance</button>
        </div>
      </div>
      ${
        sectionSummary.length === 0
          ? `<p class="card-sub">No active courses or sections configured yet.</p>`
          : `<div class="table-wrap"><table>
              <thead><tr><th>Course</th><th>Section</th><th>Students</th><th>Present</th><th>Absent</th><th>Leave</th><th>Today %</th></tr></thead>
              <tbody>
                ${sectionSummary
                  .map(
                    (row) => `<tr class="clickable-row dash-sec-row" data-sec="${esc(row.sectionId)}" data-course="${esc(row.courseName)}">
                    <td><strong>${esc(row.courseName)}</strong></td>
                    <td>${esc(row.sectionName)} <small>(${esc(row.sectionId)})</small></td>
                    <td>${row.totalStudents}</td>
                    <td><span class="pill pill-success">${row.present}</span></td>
                    <td><span class="pill ${row.absent > 0 ? "pill-danger" : "pill-info"}">${row.absent}</span></td>
                    <td>${row.leave}</td>
                    <td><strong>${row.pct}%</strong></td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table></div>`
      }
    </section>

    ${renderRunningMonthAbsentCardHtml()}
  `;

  el.querySelectorAll("[data-go]").forEach((node) => {
    node.addEventListener("click", () => navigateTo(node.dataset.go));
  });
  document.getElementById("kpi-present-card")?.addEventListener("click", () =>
    openAttendanceStatusModal({ date: today, statusFilter: "P" })
  );
  document.getElementById("kpi-absent-card")?.addEventListener("click", () =>
    openAttendanceStatusModal({ date: today, statusFilter: "A" })
  );
  document.getElementById("kpi-leave-card")?.addEventListener("click", () =>
    openAttendanceStatusModal({ date: today, statusFilter: "L" })
  );
  document.getElementById("dash-view-present-btn")?.addEventListener("click", () =>
    openAttendanceStatusModal({ date: today, statusFilter: "P" })
  );
  document.getElementById("dash-view-absent-btn")?.addEventListener("click", () =>
    openAttendanceStatusModal({ date: today, statusFilter: "A" })
  );
  el.querySelectorAll(".dash-sec-row").forEach((row) => {
    row.addEventListener("click", () =>
      openAttendanceStatusModal({
        date: today,
        courseFilter: row.dataset.course,
        sectionFilter: row.dataset.sec,
        statusFilter: "ALL"
      })
    );
  });

  bindRunningMonthAbsentCardEvents(() => renderDashboard(el));
}

// 2. STUDENTS
let studentSearchQuery = "";
function getFilteredStudents() {
  const q = studentSearchQuery.trim().toLowerCase();
  return state.students.filter(
    (s) =>
      !isDeletedStatus(s.Status) &&
      (!q ||
        (s.StudentName || "").toLowerCase().includes(q) ||
        (s.StudentID || "").toLowerCase().includes(q) ||
        (s.Course || "").toLowerCase().includes(q) ||
        (s.SectionID || "").toLowerCase().includes(q))
  );
}

function renderStudentRowsHtml(rows) {
  if (rows.length === 0) {
    return `<tr><td colspan="8">No matching students found.</td></tr>`;
  }
  return rows
    .map(
      (s) => `<tr>
      <td>${esc(s.StudentID)}</td>
      <td><strong>${esc(s.StudentName)}</strong></td>
      <td>${esc(s.Course || "-")}</td>
      <td>${esc(s.SectionID || "-")}</td>
      <td>${esc(s.MobileNumber || "-")}</td>
      <td>${esc(s.ParentEmail || "-")}</td>
      <td><span class="pill ${isActiveStatus(s.Status) ? "pill-success" : "pill-danger"}">${esc(s.Status)}</span></td>
      <td>
        <div style="display:flex; gap:6px; flex-wrap:nowrap;">
          <button type="button" class="btn-ghost-sm edit-stu-btn" data-id="${esc(s.StudentID)}">Edit</button>
          <button type="button" class="btn-ghost-sm delete-stu-btn" style="color:var(--danger, #c62828);" data-id="${esc(s.StudentID)}">Delete</button>
        </div>
      </td>
    </tr>`
    )
    .join("");
}

async function performWebDeleteStudent(st) {
  if (!st) return;
  const q = getOfflineQueue();
  const hasOfflineCreate = q.some((x) => x.action === "addStudent" && x.data?.studentId === st.StudentID);
  const cleanedQueue = q.filter(
    (x) => !((x.action === "addStudent" || x.action === "updateStudent") && x.data?.studentId === st.StudentID)
  );
  saveOfflineQueue(cleanedQueue);

  if (!hasOfflineCreate) {
    if (!navigator.onLine) {
      enqueueOfflineAction("deleteStudent", { studentId: st.StudentID }, `Delete ${st.StudentName}`);
    } else {
      await callGas("deleteStudent", { studentId: st.StudentID });
    }
  }
  state.students = state.students.filter((s) => s.StudentID !== st.StudentID);
  recalculateLocalSectionCounts();
  state.lastSyncTime = new Date().toISOString();
  saveWebCache();
  setSyncBadge(navigator.onLine ? "Cloud Synchronized" : "Offline Queued", navigator.onLine ? "success" : "warn");
}

function bindStudentEditButtons(scopeEl) {
  scopeEl.querySelectorAll(".edit-stu-btn").forEach((b) =>
    b.addEventListener("click", () => {
      const st = state.students.find((x) => x.StudentID === b.dataset.id);
      if (st) openStudentModal(st);
    })
  );
  scopeEl.querySelectorAll(".delete-stu-btn").forEach((b) =>
    b.addEventListener("click", async () => {
      const st = state.students.find((x) => x.StudentID === b.dataset.id);
      if (!st) return;
      if (!window.confirm(`Delete ${st.StudentName} (${st.StudentID})? Historical attendance will be preserved.`)) return;
      b.disabled = true;
      try {
        await performWebDeleteStudent(st);
        renderCurrentView();
        showToast("Student deleted.");
      } catch (err) {
        b.disabled = false;
        showToast("Failed to delete student: " + (err?.message || "Unknown error"));
      }
    })
  );
}

function renderStudents(el) {
  const rows = getFilteredStudents();

  el.innerHTML = `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 id="students-count-title" class="card-title">Student Directory (${rows.length})</h2>
          <p class="card-sub">Changes save directly to Google Sheets and sync to mobile devices.</p>
        </div>
        <div class="toolbar">
          <button type="button" id="add-student-btn" class="btn-primary">+ Add Student</button>
          <button type="button" id="import-csv-btn" class="btn-secondary">Import CSV</button>
          <button type="button" id="export-students-xlsx" class="btn-secondary">Export Excel (.xlsx)</button>
        </div>
      </div>

      <div class="toolbar" style="margin-bottom:14px;">
        <div class="field-group" style="flex:1; min-width:240px;">
          <input type="text" id="student-search-input" placeholder="Search by name, ID, course, or section..." value="${esc(studentSearchQuery)}" />
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead><tr><th>Student ID</th><th>Name</th><th>Course</th><th>Section</th><th>Mobile</th><th>Parent Email</th><th>Status</th><th>Action</th></tr></thead>
          <tbody id="students-tbody">${renderStudentRowsHtml(rows)}</tbody>
        </table>
      </div>
    </section>
  `;

  document.getElementById("student-search-input").addEventListener("input", (e) => {
    studentSearchQuery = e.target.value;
    const filtered = getFilteredStudents();
    const title = document.getElementById("students-count-title");
    const tbody = document.getElementById("students-tbody");
    if (title) title.textContent = `Student Directory (${filtered.length})`;
    if (tbody) {
      tbody.innerHTML = renderStudentRowsHtml(filtered);
      bindStudentEditButtons(tbody);
    }
  });
  document.getElementById("add-student-btn").addEventListener("click", () => openStudentModal(null));
  document.getElementById("export-students-xlsx").addEventListener("click", () => {
    const headers = ["StudentID", "StudentName", "Course", "SectionID", "MobileNumber", "ParentEmail", "AdmissionDate", "Status"];
    const dataRows = state.students.filter((s) => !isDeletedStatus(s.Status)).map((s) => headers.map((h) => s[h] || ""));
    downloadExcelXlsx("GSC_Students", "Students", headers, dataRows);
  });
  document.getElementById("import-csv-btn").addEventListener("click", () => openCsvImportModal());
  bindStudentEditButtons(el);
}

function openStudentModal(existing) {
  const secOptions = state.sections
    .filter((s) => isActiveStatus(s.Status))
    .map(
      (s) =>
        `<option value="${esc(s.SectionID)}" data-course="${esc(s.CourseName)}" ${
          existing && existing.SectionID === s.SectionID ? "selected" : ""
        }>${esc(s.CourseName)} - ${esc(s.SectionName)} (${esc(s.SectionID)})</option>`
    )
    .join("");

  openModal(
    existing ? `Edit Student (${existing.StudentID})` : "Add New Student",
    `<form id="stu-modal-form" class="form-stack">
      <div class="field-group"><label>Student Name *</label><input type="text" id="m-stu-name" required value="${esc(existing?.StudentName || "")}"/></div>
      <div class="field-group"><label>Section</label><select id="m-stu-sec"><option value="">-- Unassigned --</option>${secOptions}</select></div>
      <div class="field-group"><label>Course</label><input type="text" id="m-stu-course" value="${esc(existing?.Course || "")}"/></div>
      <div class="form-grid">
        <div class="field-group"><label>Mobile Number</label><input type="text" id="m-stu-mob" value="${esc(existing?.MobileNumber || "")}"/></div>
        <div class="field-group"><label>Parent Email</label><input type="email" id="m-stu-email" value="${esc(existing?.ParentEmail || "")}"/></div>
      </div>
      ${
        existing
          ? `<div class="field-group"><label>Status</label><select id="m-stu-status">
              <option value="ACTIVE" ${isActiveStatus(existing.Status) ? "selected" : ""}>ACTIVE</option>
              <option value="INACTIVE" ${!isActiveStatus(existing.Status) ? "selected" : ""}>INACTIVE</option>
            </select></div>`
          : ""
      }
      <div id="stu-modal-error" class="alert-box alert-error hidden" role="alert"></div>
      <div class="toolbar">
        <button type="submit" id="stu-submit-btn" class="btn-primary btn-lg" style="flex:1;">${existing ? "Save Changes" : "Create Student"}</button>
        ${existing ? `<button type="button" id="stu-delete-btn" class="btn-secondary">Delete</button>` : ""}
      </div>
    </form>`,
    () => {
      const secSel = document.getElementById("m-stu-sec");
      const errBox = document.getElementById("stu-modal-error");
      const submitBtn = document.getElementById("stu-submit-btn");
      let isSubmitting = false;
      const pendingKey = generateIdempotencyKey("STU");

      secSel.addEventListener("change", () => {
        const opt = secSel.options[secSel.selectedIndex];
        if (opt && opt.dataset.course) {
          document.getElementById("m-stu-course").value = opt.dataset.course;
        }
      });

      document.getElementById("stu-modal-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        if (isSubmitting) return;
        errBox.classList.add("hidden");

        const name = document.getElementById("m-stu-name").value.trim();
        const sectionId = secSel.value;
        const course = document.getElementById("m-stu-course").value.trim();
        const mobileNumber = document.getElementById("m-stu-mob").value.trim();
        const parentEmail = document.getElementById("m-stu-email").value.trim();
        const status = existing ? document.getElementById("m-stu-status").value : "ACTIVE";

        const dup = findDuplicateStudentRecord(state.students, {
          name,
          mobile: mobileNumber,
          course,
          sectionId,
          excludeStudentId: existing?.StudentID || ""
        });
        if (dup) {
          errBox.textContent = "Student already exists.";
          errBox.classList.remove("hidden");
          return;
        }

        isSubmitting = true;
        submitBtn.disabled = true;
        submitBtn.textContent = existing ? "Saving..." : "Creating...";

        const payload = {
          studentId: existing?.StudentID || (navigator.onLine ? undefined : `STU_OFF_${Date.now()}`),
          studentName: name,
          course,
          sectionId,
          mobileNumber,
          parentEmail,
          admissionDate: existing?.AdmissionDate || todayStr(),
          status,
          idempotencyKey: pendingKey,
          expectedVersion: existing ? Number(existing.Version || 1) : undefined
        };

        if (!navigator.onLine) {
          const actionName = existing ? "updateStudent" : "addStudent";
          enqueueOfflineAction(actionName, payload, `Student ${name}`);
          const localRec = {
            StudentID: payload.studentId,
            StudentName: name,
            Course: course,
            SectionID: sectionId,
            MobileNumber: mobileNumber,
            ParentEmail: parentEmail,
            AdmissionDate: payload.admissionDate,
            Status: status,
            UpdatedAt: new Date().toISOString(),
            Version: String((Number(existing?.Version || 0)) + 1)
          };
          if (existing) {
            state.students = state.students.map((s) => (s.StudentID === existing.StudentID ? localRec : s));
          } else {
            state.students = [...state.students, localRec];
          }
          recalculateLocalSectionCounts();
          saveWebCache();
          closeModal();
          renderCurrentView();
          showToast("Saved offline. Will sync automatically when online.");
          return;
        }

        try {
          const saved = await callGas(existing ? "updateStudent" : "addStudent", payload);
          const rec = saved && saved.StudentID ? saved : {
            StudentID: existing?.StudentID || payload.studentId || generateIdempotencyKey("STU"),
            StudentName: name,
            Course: course,
            SectionID: sectionId,
            MobileNumber: mobileNumber,
            ParentEmail: parentEmail,
            AdmissionDate: payload.admissionDate,
            Status: status,
            UpdatedAt: new Date().toISOString(),
            Version: String((Number(existing?.Version || 0)) + 1)
          };
          if (existing) {
            state.students = state.students.map((s) => (s.StudentID === rec.StudentID ? rec : s));
          } else if (!state.students.some((s) => s.StudentID === rec.StudentID)) {
            state.students = [...state.students, rec];
          }
          recalculateLocalSectionCounts();
          state.lastSyncTime = new Date().toISOString();
          saveWebCache();
          setSyncBadge("Cloud Synchronized", "success");
          closeModal();
          renderCurrentView();
          showToast(existing ? "Student updated." : "Student created.");
        } catch (err) {
          errBox.textContent = err.message || "Unable to save student.";
          errBox.classList.remove("hidden");
          isSubmitting = false;
          submitBtn.disabled = false;
          submitBtn.textContent = existing ? "Save Changes" : "Create Student";
        }
      });

      const delBtn = document.getElementById("stu-delete-btn");
      if (delBtn && existing) {
        delBtn.addEventListener("click", async () => {
          if (isSubmitting) return;
          if (!window.confirm(`Delete ${existing.StudentName} (${existing.StudentID})? Historical attendance will be preserved.`)) return;
          isSubmitting = true;
          delBtn.disabled = true;
          submitBtn.disabled = true;
          try {
            await performWebDeleteStudent(existing);
            closeModal();
            renderCurrentView();
            showToast("Student deleted.");
          } catch (err) {
            errBox.textContent = err.message || "Failed to delete student.";
            errBox.classList.remove("hidden");
            isSubmitting = false;
            delBtn.disabled = false;
            submitBtn.disabled = false;
          }
        });
      }
    }
  );
}

function openCsvImportModal() {
  openModal(
    "Bulk Import Students (CSV)",
    `<form id="csv-import-form" class="form-stack">
      <p class="card-sub">Paste CSV lines or choose a .csv file. Format: <code>StudentName,Course,SectionID,Mobile,ParentEmail</code></p>
      <input type="file" id="csv-file-picker" accept=".csv,text/csv" />
      <textarea id="csv-text-area" rows="7" placeholder="Aarav Sharma,Electrical,SEC001,9876543210,parent@example.com"></textarea>
      <button type="submit" class="btn-primary btn-lg">Import Students</button>
    </form>`,
    () => {
      document.getElementById("csv-file-picker").addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (file) document.getElementById("csv-text-area").value = await file.text();
      });
      document.getElementById("csv-import-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const lines = document
          .getElementById("csv-text-area")
          .value.split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const start = lines[0] && /studentname|name/i.test(lines[0]) ? 1 : 0;
        const students = [];
        for (let i = start; i < lines.length; i++) {
          const cols = lines[i].split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
          if (!cols[0]) continue;
          const hasId = /^STU/i.test(cols[0]);
          students.push({
            studentId: hasId ? cols[0] : "",
            studentName: hasId ? cols[1] || "" : cols[0],
            course: cols[hasId ? 2 : 1] || "",
            sectionId: cols[hasId ? 3 : 2] || "",
            mobileNumber: cols[hasId ? 4 : 3] || "",
            parentEmail: cols[hasId ? 5 : 4] || "",
            admissionDate: todayStr(),
            status: "ACTIVE"
          });
        }
        if (students.length === 0) return showToast("No valid rows found.");
        try {
          await callGas("importStudents", { students });
          closeModal();
          showToast(`Imported ${students.length} student(s).`);
          await refreshAllData(true);
        } catch (err) {
          showToast("Import error: " + err.message);
        }
      });
    }
  );
}

// 3. TEACHERS
let teacherStatusFilter = "ALL";
let teacherSearchQuery = "";

function getFilteredTeachers() {
  const q = teacherSearchQuery.trim().toLowerCase();
  const secMap = new Map(state.sections.map((s) => [s.SectionID, s]));
  const activeSecIds = new Set(state.sections.filter((s) => isActiveStatus(s.Status)).map((s) => s.SectionID));
  return state.teachers.filter((t) => {
    const st = getTeacherStatus(t);
    if (isDeletedStatus(st)) return false;
    if (teacherStatusFilter === "ACTIVE" && st !== "ACTIVE") return false;
    if (teacherStatusFilter === "INACTIVE" && st !== "INACTIVE") return false;
    if (!q) return true;
    const assigned = state.teacherAssignments
      .filter((ta) => isActiveStatus(ta.Status) && ta.TeacherID === t.TeacherID && activeSecIds.has(ta.SectionID))
      .map((ta) => {
        const s = secMap.get(ta.SectionID);
        return s ? `${s.CourseName} - ${s.SectionName}` : ta.SectionID;
      })
      .join(" ")
      .toLowerCase();
    return (
      String(t.TeacherName || "").toLowerCase().includes(q) ||
      String(t.TeacherID || "").toLowerCase().includes(q) ||
      String(t.Department || "").toLowerCase().includes(q) ||
      String(t.MobileNumber || "").toLowerCase().includes(q) ||
      assigned.includes(q)
    );
  });
}

function renderTeacherRowsHtml(list, secMap, activeSecIds) {
  if (list.length === 0) {
    return `<tr><td colspan="7">No teachers match the selected filter.</td></tr>`;
  }
  return list
    .map((t) => {
      const status = getTeacherStatus(t);
      const isAct = status === "ACTIVE";
      const assigned = state.teacherAssignments
        .filter((ta) => isActiveStatus(ta.Status) && ta.TeacherID === t.TeacherID && activeSecIds.has(ta.SectionID))
        .map((ta) => {
          const s = secMap.get(ta.SectionID);
          return s ? `${s.CourseName} - ${s.SectionName}` : ta.SectionID;
        });
      return `<tr>
      <td>${esc(t.TeacherID)}</td>
      <td><strong>${esc(t.TeacherName)}</strong></td>
      <td>${esc(t.Department || "General")}</td>
      <td>${
        assigned.length === 0
          ? `<small>Unassigned</small>`
          : `<div class="section-tag-list">${assigned
              .map((lbl) => `<span class="pill pill-info">${esc(lbl)}</span>`)
              .join("")}</div>`
      }</td>
      <td>${esc(t.MobileNumber || "-")} &bull; ${esc(t.Email || "-")}</td>
      <td><span class="pill ${isAct ? "pill-success" : "pill-danger"}">${esc(status)}</span></td>
      <td>
        <div class="toolbar">
          <button type="button" class="btn-ghost-sm edit-tch-btn" data-id="${esc(t.TeacherID)}">Edit</button>
          <button type="button" class="btn-ghost-sm assign-tch-btn" data-id="${esc(t.TeacherID)}" ${!isAct ? "disabled" : ""}>Sections</button>
          <button type="button" class="btn-ghost-sm reset-tch-btn" data-id="${esc(t.TeacherID)}">Reset Pwd</button>
          <button type="button" class="btn-ghost-sm toggle-tch-btn" data-id="${esc(t.TeacherID)}" data-next="${isAct ? "INACTIVE" : "ACTIVE"}">${isAct ? "Deactivate" : "Activate"}</button>
          <button type="button" class="btn-ghost-sm del-tch-btn" style="color:var(--danger, #c62828);" data-id="${esc(t.TeacherID)}">Delete</button>
        </div>
      </td>
    </tr>`;
    })
    .join("");
}

async function performWebDeleteTeacher(t) {
  if (!t) return;
  const q = getOfflineQueue();
  const hasOfflineCreate = q.some((x) => x.action === "createTeacher" && x.data?.teacherId === t.TeacherID);
  const cleanedQueue = q.filter(
    (x) =>
      !(
        (x.action === "createTeacher" || x.action === "updateTeacher" || x.action === "toggleTeacherStatus" || x.action === "resetTeacherPassword") &&
        x.data?.teacherId === t.TeacherID
      )
  );
  saveOfflineQueue(cleanedQueue);

  if (!hasOfflineCreate) {
    if (!navigator.onLine) {
      enqueueOfflineAction("deleteTeacher", { teacherId: t.TeacherID }, `Delete Teacher ${t.TeacherName}`);
    } else {
      await callGas("deleteTeacher", { teacherId: t.TeacherID });
    }
  }
  const today = todayStr();
  state.teachers = state.teachers.map((x) =>
    x.TeacherID === t.TeacherID
      ? { ...x, Status: "DELETED", AccountStatus: "DELETED", UpdatedAt: new Date().toISOString() }
      : x
  );
  state.teacherAssignments = state.teacherAssignments.map((ta) =>
    ta.TeacherID === t.TeacherID && isActiveStatus(ta.Status)
      ? { ...ta, Status: "INACTIVE", EndDate: today }
      : ta
  );
  state.lastSyncTime = new Date().toISOString();
  saveWebCache();
  setSyncBadge(navigator.onLine ? "Cloud Synchronized" : "Offline Queued", navigator.onLine ? "success" : "warn");
}

function bindTeacherRowButtons(scopeEl) {
  scopeEl.querySelectorAll(".edit-tch-btn").forEach((b) =>
    b.addEventListener("click", () => {
      const t = state.teachers.find((x) => x.TeacherID === b.dataset.id);
      if (t) openTeacherModal(t);
    })
  );
  scopeEl.querySelectorAll(".assign-tch-btn").forEach((b) =>
    b.addEventListener("click", () => {
      assignTargetTeacher = b.dataset.id;
      assignSelectedSections.clear();
      navigateTo("assignments");
    })
  );
  scopeEl.querySelectorAll(".reset-tch-btn").forEach((b) =>
    b.addEventListener("click", () => {
      const t = state.teachers.find((x) => x.TeacherID === b.dataset.id);
      if (t) openResetTeacherPwdModal(t);
    })
  );
  scopeEl.querySelectorAll(".toggle-tch-btn").forEach((b) =>
    b.addEventListener("click", async () => {
      b.disabled = true;
      const nextStatus = b.dataset.next;
      try {
        await callGas("toggleTeacherStatus", { teacherId: b.dataset.id, status: nextStatus });
        state.teachers = state.teachers.map((t) =>
          t.TeacherID === b.dataset.id
            ? { ...t, Status: nextStatus, AccountStatus: nextStatus, UpdatedAt: new Date().toISOString() }
            : t
        );
        saveWebCache();
        setSyncBadge("Cloud Synchronized", "success");
        renderCurrentView();
        showToast(`Teacher marked ${nextStatus}.`);
      } catch (err) {
        b.disabled = false;
        showToast("Error: " + err.message);
      }
    })
  );
  scopeEl.querySelectorAll(".del-tch-btn").forEach((b) =>
    b.addEventListener("click", async () => {
      const t = state.teachers.find((x) => x.TeacherID === b.dataset.id);
      if (!t) return;
      if (
        !window.confirm(
          `Delete teacher ${t.TeacherName} (${t.TeacherID})? They will no longer be able to log in on App or Website, and their section assignments will be deactivated. Historical attendance will be preserved.`
        )
      ) {
        return;
      }
      b.disabled = true;
      try {
        await performWebDeleteTeacher(t);
        renderCurrentView();
        showToast("Teacher deleted & login blocked.");
      } catch (err) {
        b.disabled = false;
        showToast("Error: " + err.message);
      }
    })
  );
}

function renderTeachers(el) {
  const secMap = new Map(state.sections.map((s) => [s.SectionID, s]));
  const activeSecIds = new Set(state.sections.filter((s) => isActiveStatus(s.Status)).map((s) => s.SectionID));
  const nonDeletedTeachers = state.teachers.filter((t) => !isDeletedStatus(getTeacherStatus(t)));
  const filteredTeachers = getFilteredTeachers();

  el.innerHTML = `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 id="teachers-count-title" class="card-title">Manage Teachers (${filteredTeachers.length})</h2>
          <p class="card-sub">View assigned sections, update settings/passwords, or delete teacher access.</p>
        </div>
        <button type="button" id="add-teacher-btn" class="btn-primary">+ Create Teacher</button>
      </div>
      <div class="toolbar" style="margin-bottom:12px;">
        <div class="field-group" style="flex:1; min-width:240px;">
          <input type="text" id="teacher-search-input" placeholder="Search by teacher name, ID, department, or batch..." value="${esc(teacherSearchQuery)}" />
        </div>
      </div>
      <div class="chip-row" style="margin-bottom:14px;">
        ${[
          ["ALL", `All (${nonDeletedTeachers.length})`],
          ["ACTIVE", `Active (${nonDeletedTeachers.filter((t) => getTeacherStatus(t) === "ACTIVE").length})`],
          ["INACTIVE", `Inactive (${nonDeletedTeachers.filter((t) => getTeacherStatus(t) === "INACTIVE").length})`]
        ]
          .map(
            ([k, lbl]) =>
              `<button type="button" class="chip ${teacherStatusFilter === k ? "active" : ""}" data-tf="${k}">${lbl}</button>`
          )
          .join("")}
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Teacher ID</th><th>Name</th><th>Department</th><th>Assigned Sections</th><th>Mobile / Email</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody id="teachers-tbody">${renderTeacherRowsHtml(filteredTeachers, secMap, activeSecIds)}</tbody>
        </table>
      </div>
    </section>
  `;

  document.getElementById("teacher-search-input").addEventListener("input", (e) => {
    teacherSearchQuery = e.target.value;
    const filtered = getFilteredTeachers();
    const title = document.getElementById("teachers-count-title");
    const tbody = document.getElementById("teachers-tbody");
    if (title) title.textContent = `Manage Teachers (${filtered.length})`;
    if (tbody) {
      tbody.innerHTML = renderTeacherRowsHtml(filtered, secMap, activeSecIds);
      bindTeacherRowButtons(tbody);
    }
  });
  el.querySelectorAll("[data-tf]").forEach((btn) =>
    btn.addEventListener("click", () => {
      teacherStatusFilter = btn.dataset.tf;
      renderTeachers(el);
    })
  );
  document.getElementById("add-teacher-btn").addEventListener("click", () => openTeacherModal(null));
  bindTeacherRowButtons(el);
}

function generateStrongPassword(len = 8) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function openTeacherModal(existing) {
  const curStatus = existing ? getTeacherStatus(existing) : "ACTIVE";
  openModal(
    existing ? `Edit Teacher Settings (${existing.TeacherID})` : "Create Teacher Account",
    `<form id="tch-modal-form" class="form-stack">
      <div class="field-group"><label>Teacher Name *</label><input type="text" id="m-tch-name" required value="${esc(existing?.TeacherName || "")}"/></div>
      <div class="field-group"><label>Department</label><input type="text" id="m-tch-dept" value="${esc(existing?.Department || "")}"/></div>
      <div class="form-grid">
        <div class="field-group"><label>Mobile</label><input type="text" id="m-tch-mob" value="${esc(existing?.MobileNumber || "")}"/></div>
        <div class="field-group"><label>Email</label><input type="email" id="m-tch-email" value="${esc(existing?.Email || "")}"/></div>
      </div>
      <div class="field-group">
        <label>${existing ? "New Password (optional, min 6 chars)" : "Unique Teacher Password (min 6 chars) *"}</label>
        <div class="password-wrap">
          <input type="text" id="m-tch-pwd" ${existing ? "" : "required minlength=\"6\""} />
          <button type="button" id="gen-tch-pwd" class="btn-ghost-sm">Generate</button>
        </div>
      </div>
      ${
        existing
          ? `<div class="field-group"><label>Status</label><select id="m-tch-status">
              <option value="ACTIVE" ${curStatus === "ACTIVE" ? "selected" : ""}>ACTIVE</option>
              <option value="INACTIVE" ${curStatus === "INACTIVE" ? "selected" : ""}>INACTIVE</option>
            </select></div>`
          : ""
      }
      <p id="tch-modal-error" style="color:var(--danger, #c62828); font-size:0.85rem; margin:0; display:none;"></p>
      <div class="toolbar" style="justify-content:space-between; width:100%;">
        ${
          existing
            ? `<button type="button" id="tch-modal-delete-btn" class="btn-ghost-sm" style="color:var(--danger, #c62828);">Delete Teacher</button>`
            : `<span></span>`
        }
        <button type="submit" id="tch-submit-btn" class="btn-primary btn-lg">${existing ? "Save Changes" : "Create Teacher"}</button>
      </div>
    </form>`,
    () => {
      const genBtn = document.getElementById("gen-tch-pwd");
      if (genBtn) genBtn.addEventListener("click", () => {
        document.getElementById("m-tch-pwd").value = generateStrongPassword(8);
      });
      const delBtn = document.getElementById("tch-modal-delete-btn");
      if (delBtn && existing) {
        delBtn.addEventListener("click", async () => {
          if (
            !window.confirm(
              `Delete teacher ${existing.TeacherName} (${existing.TeacherID})? They will no longer be able to log in on App or Website. Historical attendance will be preserved.`
            )
          ) {
            return;
          }
          delBtn.disabled = true;
          try {
            await performWebDeleteTeacher(existing);
            closeModal();
            renderCurrentView();
            showToast("Teacher deleted & login blocked.");
          } catch (err) {
            delBtn.disabled = false;
            const errEl = document.getElementById("tch-modal-error");
            if (errEl) {
              errEl.textContent = err?.message || "Failed to delete teacher.";
              errEl.style.display = "block";
            }
          }
        });
      }
      const pendingKey = generateIdempotencyKey("TCH");
      let isSubmitting = false;
      const submitBtn = document.getElementById("tch-submit-btn");
      const errEl = document.getElementById("tch-modal-error");
      document.getElementById("tch-modal-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        if (isSubmitting) return;
        const pwdVal = document.getElementById("m-tch-pwd").value.trim();
        if (pwdVal && pwdVal.length < 6) {
          if (errEl) {
            errEl.textContent = "Password must be at least 6 characters.";
            errEl.style.display = "block";
          }
          return;
        }
        if (errEl) errEl.style.display = "none";
        isSubmitting = true;
        submitBtn.disabled = true;
        submitBtn.textContent = existing ? "Saving..." : "Creating...";

        const payload = {
          teacherId: existing?.TeacherID || undefined,
          teacherName: document.getElementById("m-tch-name").value.trim(),
          department: document.getElementById("m-tch-dept").value.trim(),
          mobileNumber: document.getElementById("m-tch-mob").value.trim(),
          email: document.getElementById("m-tch-email").value.trim(),
          idempotencyKey: pendingKey
        };
        if (existing) {
          payload.status = document.getElementById("m-tch-status").value;
          if (pwdVal) payload.password = pwdVal;
        } else {
          payload.password = pwdVal;
        }
        try {
          const saved = await callGas(existing ? "updateTeacher" : "createTeacher", payload);
          const rec = saved && saved.TeacherID ? saved : {
            TeacherID: existing?.TeacherID || generateIdempotencyKey("TCH"),
            TeacherName: payload.teacherName,
            Department: payload.department,
            MobileNumber: payload.mobileNumber,
            Email: payload.email,
            Status: payload.status || "ACTIVE",
            AccountStatus: payload.status || "ACTIVE",
            UpdatedAt: new Date().toISOString()
          };
          if (existing) {
            state.teachers = state.teachers.map((t) => (t.TeacherID === rec.TeacherID ? { ...t, ...rec } : t));
          } else {
            state.teachers = [...state.teachers, rec];
          }
          saveWebCache();
          setSyncBadge("Cloud Synchronized", "success");
          closeModal();
          renderCurrentView();
          showToast(existing ? "Teacher updated." : "Teacher created.");
        } catch (err) {
          isSubmitting = false;
          submitBtn.disabled = false;
          submitBtn.textContent = existing ? "Save Changes" : "Create Teacher";
          if (errEl) {
            errEl.textContent = err?.message || "Failed to save teacher.";
            errEl.style.display = "block";
          }
          showToast("Error: " + err.message);
        }
      });
    }
  );
}

function openResetTeacherPwdModal(teacher) {
  openModal(
    `Reset Password: ${teacher.TeacherName}`,
    `<form id="rst-pwd-form" class="form-stack">
      <div class="field-group">
        <label>New Unique Password (min 6 chars)</label>
        <div class="password-wrap">
          <input type="text" id="rst-tch-pwd" required minlength="6" />
          <button type="button" id="rst-gen-btn" class="btn-ghost-sm">Generate</button>
        </div>
      </div>
      <button type="submit" class="btn-primary btn-lg">Update Teacher Password</button>
    </form>`,
    () => {
      document.getElementById("rst-gen-btn").addEventListener("click", () => {
        document.getElementById("rst-tch-pwd").value = generateStrongPassword(8);
      });
      document.getElementById("rst-pwd-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          await callGas("resetTeacherPassword", {
            teacherId: teacher.TeacherID,
            newPassword: document.getElementById("rst-tch-pwd").value
          });
          closeModal();
          showToast("Teacher password updated.");
        } catch (err) {
          showToast("Error: " + err.message);
        }
      });
    }
  );
}

// 4. COURSES & SECTIONS
function renderCourses(el) {
  const teacherMap = new Map(state.teachers.map((t) => [t.TeacherID, t]));
  el.innerHTML = `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Courses &amp; Sections (${state.sections.length})</h2>
          <p class="card-sub">Manage trade courses, batches, assigned teachers, and academic year enrollment.</p>
        </div>
        <button type="button" id="add-section-btn" class="btn-primary">+ Create Course &amp; Section</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Section ID</th><th>Course Name</th><th>Section / Batch</th><th>Academic Year</th><th>Students</th><th>Assigned Teachers</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${
              state.sections.length === 0
                ? `<tr><td colspan="8">No sections configured.</td></tr>`
                : state.sections
                    .map((s) => {
                      const isAct = isActiveStatus(s.Status);
                      const assignedTeachers = state.teacherAssignments
                        .filter((ta) => isActiveStatus(ta.Status) && ta.SectionID === s.SectionID)
                        .map((ta) => teacherMap.get(ta.TeacherID))
                        .filter((t) => t && getTeacherStatus(t) === "ACTIVE")
                        .map((t) => t.TeacherName);
                      return `<tr>
                      <td>${esc(s.SectionID)}</td>
                      <td><strong>${esc(s.CourseName)}</strong></td>
                      <td>${esc(s.SectionName)}</td>
                      <td>${esc(s.AcademicYear)}</td>
                      <td>${esc(s.TotalStudents || 0)}</td>
                      <td>${assignedTeachers.length ? esc(assignedTeachers.join(", ")) : "<small>None</small>"}</td>
                      <td><span class="pill ${isAct ? "pill-success" : "pill-danger"}">${esc(s.Status)}</span></td>
                      <td><button type="button" class="btn-ghost-sm toggle-sec-btn" data-id="${esc(s.SectionID)}" data-next="${isAct ? "INACTIVE" : "ACTIVE"}">${isAct ? "Deactivate" : "Activate"}</button></td>
                    </tr>`;
                    })
                    .join("")
            }
          </tbody>
        </table>
      </div>
    </section>
  `;

  el.querySelectorAll(".toggle-sec-btn").forEach((b) =>
    b.addEventListener("click", async () => {
      b.disabled = true;
      const nextStatus = b.dataset.next;
      try {
        await callGas("updateSection", { sectionId: b.dataset.id, status: nextStatus });
        state.sections = state.sections.map((sec) =>
          sec.SectionID === b.dataset.id ? { ...sec, Status: nextStatus, UpdatedAt: new Date().toISOString() } : sec
        );
        saveWebCache();
        setSyncBadge("Cloud Synchronized", "success");
        renderCourses(el);
        showToast(`Section marked ${nextStatus}.`);
      } catch (err) {
        b.disabled = false;
        showToast("Error: " + err.message);
      }
    })
  );

  document.getElementById("add-section-btn").addEventListener("click", () => {
    openModal(
      "Create Course & Section",
      `<form id="sec-form" class="form-stack">
        <div class="field-group"><label>Course Name *</label><input type="text" id="m-sec-course" required placeholder="e.g., Electrical Trade" /></div>
        <div class="field-group"><label>Section Name *</label><input type="text" id="m-sec-name" required placeholder="e.g., Batch A" /></div>
        <div class="field-group"><label>Academic Year</label><input type="text" id="m-sec-year" value="${esc(state.settings.AcademicYear || "2026-2027")}" /></div>
        <button type="submit" id="sec-submit-btn" class="btn-primary btn-lg">Create Course &amp; Section</button>
      </form>`,
      () => {
        let isSubmitting = false;
        const submitBtn = document.getElementById("sec-submit-btn");
        document.getElementById("sec-form").addEventListener("submit", async (e) => {
          e.preventDefault();
          if (isSubmitting) return;
          isSubmitting = true;
          submitBtn.disabled = true;
          submitBtn.textContent = "Creating...";
          const payload = {
            courseName: document.getElementById("m-sec-course").value.trim(),
            sectionName: document.getElementById("m-sec-name").value.trim(),
            academicYear: document.getElementById("m-sec-year").value.trim()
          };
          try {
            const saved = await callGas("addSection", payload);
            if (saved && saved.SectionID && !state.sections.some((x) => x.SectionID === saved.SectionID)) {
              state.sections = [...state.sections, saved];
            }
            saveWebCache();
            setSyncBadge("Cloud Synchronized", "success");
            closeModal();
            renderCurrentView();
            showToast("Course & Section created.");
          } catch (err) {
            isSubmitting = false;
            submitBtn.disabled = false;
            submitBtn.textContent = "Create Course & Section";
            showToast("Error: " + err.message);
          }
        });
      }
    );
  });
}

// 5. SECTION ASSIGNMENTS (Strictly Assign Sections to Active Teachers)
let assignTargetTeacher = "";
let assignSelectedSections = new Set();

function renderAssignments(el) {
  const activeSections = state.sections.filter((s) => isActiveStatus(s.Status));
  const activeTeachers = state.teachers.filter((t) => getTeacherStatus(t) === "ACTIVE");
  const activeTeacherIds = new Set(activeTeachers.map((t) => t.TeacherID));
  const activeSectionIds = new Set(activeSections.map((s) => s.SectionID));

  if (!assignTargetTeacher || !activeTeacherIds.has(assignTargetTeacher)) {
    assignTargetTeacher = activeTeachers[0]?.TeacherID || "";
    assignSelectedSections.clear();
  }

  const alreadyAssigned = new Set(
    state.teacherAssignments
      .filter(
        (ta) =>
          isActiveStatus(ta.Status) &&
          ta.TeacherID === assignTargetTeacher &&
          activeSectionIds.has(ta.SectionID)
      )
      .map((ta) => ta.SectionID)
  );

  const activeAssignmentRows = state.teacherAssignments.filter(
    (x) => isActiveStatus(x.Status) && activeTeacherIds.has(x.TeacherID) && activeSectionIds.has(x.SectionID)
  );

  el.innerHTML = `
    <div class="two-col-grid">
      <section class="card form-stack">
        <div>
          <h3 class="card-title">Assign Sections to Teacher</h3>
          <p class="card-sub">Select an active teacher and check one or more active sections.</p>
        </div>
        ${
          activeTeachers.length === 0
            ? `<div class="alert-box alert-warn">No active teachers found. Activate or create a teacher first.</div>`
            : activeSections.length === 0
            ? `<div class="alert-box alert-warn">No active sections found. Create or activate a section first.</div>`
            : `
              <div class="field-group">
                <label>Select Active Teacher *</label>
                <select id="asg-tch-sel">
                  ${activeTeachers
                    .map(
                      (t) =>
                        `<option value="${esc(t.TeacherID)}" ${assignTargetTeacher === t.TeacherID ? "selected" : ""}>${esc(t.TeacherName)} (${esc(t.TeacherID)})</option>`
                    )
                    .join("")}
                </select>
              </div>
              <div class="card-header" style="margin-bottom:0;">
                <strong id="asg-sec-count">${assignSelectedSections.size} section(s) selected</strong>
                <div class="toolbar">
                  <button type="button" id="asg-sec-all" class="btn-ghost-sm">Select All</button>
                  <button type="button" id="asg-sec-clr" class="btn-ghost-sm">Clear</button>
                </div>
              </div>
              <div class="checklist-box">
                ${activeSections
                  .map(
                    (sec) => `<label class="check-row">
                      <span class="check-row-left">
                        <input type="checkbox" class="asg-sec-cb" value="${esc(sec.SectionID)}" ${assignSelectedSections.has(sec.SectionID) ? "checked" : ""} />
                        <span><strong>${esc(sec.CourseName)}</strong> &mdash; ${esc(sec.SectionName)}</span>
                      </span>
                      ${alreadyAssigned.has(sec.SectionID) ? `<span class="pill pill-success">Assigned</span>` : `<small>${esc(sec.SectionID)}</small>`}
                    </label>`
                  )
                  .join("")}
              </div>
              <button type="button" id="asg-tch-submit" class="btn-primary btn-lg" ${assignSelectedSections.size === 0 ? "disabled" : ""}>
                Assign ${assignSelectedSections.size} Section(s) to Teacher
              </button>
            `
        }
      </section>

      <section class="card">
        <h3 class="card-title" style="margin-bottom:12px;">Active Section Assignments (${activeAssignmentRows.length})</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Teacher</th><th>Course &amp; Section</th><th>Action</th></tr></thead>
            <tbody>
              ${
                activeAssignmentRows.length === 0
                  ? `<tr><td colspan="3">No active teacher-section assignments yet.</td></tr>`
                  : activeAssignmentRows
                      .map((ta) => {
                        const t = state.teachers.find((x) => x.TeacherID === ta.TeacherID);
                        const sec = state.sections.find((x) => x.SectionID === ta.SectionID);
                        return `<tr>
                          <td>${esc(t?.TeacherName || ta.TeacherID)}</td>
                          <td>${esc(sec ? `${sec.CourseName} - ${sec.SectionName}` : ta.SectionID)}</td>
                          <td><button type="button" class="btn-ghost-sm unassign-ta-btn" data-id="${esc(ta.AssignmentID)}">Unassign</button></td>
                        </tr>`;
                      })
                      .join("")
              }
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;

  document.getElementById("asg-tch-sel")?.addEventListener("change", (e) => {
    assignTargetTeacher = e.target.value;
    assignSelectedSections.clear();
    renderAssignments(el);
  });
  document.getElementById("asg-sec-all")?.addEventListener("click", () => {
    activeSections.forEach((s) => assignSelectedSections.add(s.SectionID));
    renderAssignments(el);
  });
  document.getElementById("asg-sec-clr")?.addEventListener("click", () => {
    assignSelectedSections.clear();
    renderAssignments(el);
  });
  el.querySelectorAll(".asg-sec-cb").forEach((cb) => {
    cb.addEventListener("change", () => {
      if (cb.checked) assignSelectedSections.add(cb.value);
      else assignSelectedSections.delete(cb.value);
      document.getElementById("asg-sec-count").textContent = `${assignSelectedSections.size} section(s) selected`;
      const btn = document.getElementById("asg-tch-submit");
      btn.disabled = assignSelectedSections.size === 0;
      btn.textContent = `Assign ${assignSelectedSections.size} Section(s) to Teacher`;
    });
  });
  document.getElementById("asg-tch-submit")?.addEventListener("click", async (e) => {
    const submitBtn = e.currentTarget;
    if (!assignTargetTeacher || assignSelectedSections.size === 0) return;
    submitBtn.disabled = true;
    submitBtn.textContent = "Assigning...";
    const secIds = Array.from(assignSelectedSections);
    try {
      const res = await callGas("assignMultipleTeacherSections", {
        teacherId: assignTargetTeacher,
        sectionIds: secIds,
        startDate: todayStr()
      });
      const added = Array.isArray(res?.assignments) ? res.assignments : [];
      if (added.length > 0) {
        for (const a of added) {
          const exists = state.teacherAssignments.some(
            (x) =>
              x.TeacherID === a.TeacherID &&
              x.SectionID === a.SectionID &&
              isActiveStatus(x.Status)
          );
          if (!exists) state.teacherAssignments = [...state.teacherAssignments, a];
        }
      } else {
        for (const sid of secIds) {
          if (!state.teacherAssignments.some((x) => x.TeacherID === assignTargetTeacher && x.SectionID === sid && isActiveStatus(x.Status))) {
            state.teacherAssignments = [
              ...state.teacherAssignments,
              {
                AssignmentID: generateIdempotencyKey("TA"),
                TeacherID: assignTargetTeacher,
                SectionID: sid,
                StartDate: todayStr(),
                EndDate: "",
                Status: "ACTIVE"
              }
            ];
          }
        }
      }
      assignSelectedSections.clear();
      saveWebCache();
      setSyncBadge("Cloud Synchronized", "success");
      showToast("Section(s) assigned to teacher.");
      renderAssignments(el);
    } catch (err) {
      submitBtn.disabled = false;
      submitBtn.textContent = `Assign ${assignSelectedSections.size} Section(s) to Teacher`;
      showToast("Error: " + err.message);
    }
  });
  el.querySelectorAll(".unassign-ta-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await callGas("removeTeacherAssignment", { assignmentId: btn.dataset.id, endDate: todayStr() });
        state.teacherAssignments = state.teacherAssignments.map((x) =>
          x.AssignmentID === btn.dataset.id ? { ...x, Status: "INACTIVE", EndDate: todayStr() } : x
        );
        saveWebCache();
        setSyncBadge("Cloud Synchronized", "success");
        showToast("Section unassigned from teacher.");
        renderAssignments(el);
      } catch (err) {
        btn.disabled = false;
        showToast("Error: " + err.message);
      }
    });
  });
}

// 6. COURSE-FIRST ATTENDANCE MARKING
let attDate = todayStr();
let attCourse = "";
let attSection = "";
let attDraft = {};
let attRemarks = {};

function renderAttendance(el) {
  const activeSections = state.sections.filter((s) => isActiveStatus(s.Status));
  const courses = [...new Set(activeSections.map((s) => s.CourseName))].sort();
  if (courses.length === 1 && !attCourse) attCourse = courses[0];
  if (attCourse && !courses.includes(attCourse)) attCourse = "";

  const courseSections = attCourse ? activeSections.filter((s) => s.CourseName === attCourse) : [];
  if (!attCourse) attSection = "";
  else if (courseSections.length === 1) attSection = courseSections[0].SectionID;
  else if (!attSection || (attSection !== "ALL_IN_COURSE" && !courseSections.some((s) => idKey(s.SectionID) === idKey(attSection)))) {
    attSection = "ALL_IN_COURSE";
  }

  const courseSecIds = new Set(courseSections.map((s) => idKey(s.SectionID)));
  const students = !attCourse
    ? []
    : state.students.filter(
        (st) =>
          isActiveStatus(st.Status) &&
          (attSection === "ALL_IN_COURSE" ? courseSecIds.has(idKey(st.SectionID)) : idKey(st.SectionID) === idKey(attSection))
      );

  const normAttDate = normalizeDateStr(attDate) || todayStr();
  attDate = normAttDate;
  const existingByStudent = new Map();
  for (const a of dedupeAttendanceList(state.attendance)) {
    if (a.AttendanceDate === normAttDate) existingByStudent.set(idKey(a.StudentID), a);
  }
  const isHoliday = state.holidays.some((h) => h.HolidayDate === normAttDate);

  for (const st of students) {
    const ex = existingByStudent.get(idKey(st.StudentID));
    if (!attDraft[st.StudentID]) {
      attDraft[st.StudentID] = ex?.Status || (isHoliday ? "H" : "P");
    }
    if (attRemarks[st.StudentID] === undefined) {
      attRemarks[st.StudentID] = ex?.Remarks || "";
    }
  }

  el.innerHTML = `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Course-First Attendance Entry</h2>
          <p class="card-sub">Step 1: Select Date &amp; Course &rarr; Step 2: Mark Present / Absent / Leave / Holiday.</p>
        </div>
        ${students.length > 0 ? `<button type="button" id="att-all-p" class="btn-secondary">Mark All Present</button>` : ""}
      </div>

      <div class="form-grid" style="margin-bottom:14px;">
        <div class="field-group">
          <label>Date</label>
          <input type="date" id="att-date-inp" value="${esc(attDate)}" />
        </div>
        <div class="field-group">
          <label>1. Select Course *</label>
          <select id="att-course-sel">
            <option value="">-- Select Course --</option>
            ${courses.map((c) => `<option value="${esc(c)}" ${attCourse === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
          </select>
        </div>
        ${
          attCourse
            ? `<div class="field-group">
                <label>2. Section</label>
                <select id="att-sec-sel">
                  ${courseSections.length > 1 ? `<option value="ALL_IN_COURSE" ${attSection === "ALL_IN_COURSE" ? "selected" : ""}>All Sections in ${esc(attCourse)}</option>` : ""}
                  ${courseSections.map((s) => `<option value="${esc(s.SectionID)}" ${attSection === s.SectionID ? "selected" : ""}>${esc(s.SectionName)} (${esc(s.SectionID)})</option>`).join("")}
                </select>
              </div>`
            : ""
        }
      </div>

      ${
        !attCourse
          ? `<div class="alert-box alert-info">Select a Course above to display its students and mark attendance.</div>`
          : students.length === 0
          ? `<div class="alert-box alert-warn">No active students assigned to ${esc(attCourse)}.</div>`
          : `
            <div class="table-wrap" style="margin-bottom:14px;">
              <table>
                <thead><tr><th>Student</th><th>Section</th><th>Status</th><th>Remarks</th></tr></thead>
                <tbody>
                  ${students
                    .map((st) => {
                      const cur = attDraft[st.StudentID] || "P";
                      const ex = existingByStudent.get(idKey(st.StudentID));
                      return `<tr>
                        <td><strong>${esc(st.StudentName)}</strong><br/><small>${esc(st.StudentID)}${ex ? ` &bull; Existing: ${esc(ex.Status)}` : ""}</small></td>
                        <td>${esc(st.SectionID)}</td>
                        <td>
                          <div class="att-btn-group">
                            ${["P", "A", "L", "H"]
                              .map(
                                (code) =>
                                  `<button type="button" class="att-btn ${cur === code ? "sel-" + code : ""}" data-st="${esc(st.StudentID)}" data-code="${code}">${code}</button>`
                              )
                              .join("")}
                          </div>
                        </td>
                        <td><input type="text" class="att-rem-inp" data-st="${esc(st.StudentID)}" value="${esc(attRemarks[st.StudentID] || "")}" placeholder="Optional remark..." /></td>
                      </tr>`;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>
            <div class="toolbar">
              <div class="field-group" style="flex:1;">
                <input type="text" id="att-reason-inp" placeholder="Correction / submission note (logged in AuditLogs)" />
              </div>
              <button type="button" id="att-save-btn" class="btn-primary btn-lg">Save Attendance (${students.length})</button>
            </div>
          `
      }
    </section>
  `;

  document.getElementById("att-date-inp").addEventListener("change", (e) => {
    attDate = e.target.value;
    attDraft = {};
    attRemarks = {};
    renderAttendance(el);
  });
  document.getElementById("att-course-sel").addEventListener("change", (e) => {
    attCourse = e.target.value;
    attDraft = {};
    attRemarks = {};
    renderAttendance(el);
  });
  const secSel = document.getElementById("att-sec-sel");
  if (secSel) {
    secSel.addEventListener("change", (e) => {
      attSection = e.target.value;
      attDraft = {};
      attRemarks = {};
      renderAttendance(el);
    });
  }
  const allP = document.getElementById("att-all-p");
  if (allP) {
    allP.addEventListener("click", () => {
      students.forEach((s) => (attDraft[s.StudentID] = "P"));
      el.querySelectorAll(".att-btn").forEach((b) => {
        const c = b.dataset.code;
        b.className = `att-btn ${c === "P" ? "sel-P" : ""}`;
      });
    });
  }
  el.querySelectorAll(".att-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sid = btn.dataset.st;
      const chosen = btn.dataset.code;
      attDraft[sid] = chosen;
      const group = btn.closest(".att-btn-group");
      if (group) {
        group.querySelectorAll(".att-btn").forEach((b) => {
          b.className = `att-btn ${b.dataset.code === chosen ? "sel-" + chosen : ""}`;
        });
      }
    });
  });
  el.querySelectorAll(".att-rem-inp").forEach((inp) => {
    inp.addEventListener("input", () => {
      attRemarks[inp.dataset.st] = inp.value;
    });
  });
  const saveBtn = document.getElementById("att-save-btn");
  if (saveBtn) {
    saveBtn.addEventListener("click", async () => {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
      const reason = document.getElementById("att-reason-inp").value.trim() || "Admin Web Portal entry";
      const nowIso = new Date().toISOString();
      const records = students.map((st) => ({
        studentId: st.StudentID,
        studentName: st.StudentName,
        sectionId: st.SectionID,
        status: attDraft[st.StudentID] || "P",
        remarks: attRemarks[st.StudentID] || "",
        syncId: generateIdempotencyKey("SYNC"),
        updatedAt: nowIso
      }));
      const payload = {
        attendanceDate: attDate,
        sectionId: attSection === "ALL_IN_COURSE" ? "" : attSection,
        reason,
        records
      };

      const patchLocalAttendance = (res = null) => {
        const resByKey = new Map();
        for (const item of res?.results || []) {
          if (item?.studentId) {
            resByKey.set(`${idKey(item.studentId)}|${normalizeDateStr(item.attendanceDate) || attDate}`, item);
          }
        }
        const localRows = records.map((r) => {
          const match = resByKey.get(`${idKey(r.studentId)}|${attDate}`);
          return {
            AttendanceID: match?.attendanceId || `ATT_${r.studentId}_${attDate}`,
            AttendanceDate: attDate,
            StudentID: r.studentId,
            StudentName: r.studentName,
            SectionID: r.sectionId,
            Status: r.status,
            TeacherID: state.userId || "ADM001",
            UpdatedAt: nowIso,
            Remarks: r.remarks,
            Version: String(match?.version || "1")
          };
        });
        state.attendance = dedupeAttendanceList([...state.attendance, ...localRows]);
        saveWebCache();
      };

      if (!navigator.onLine) {
        enqueueOfflineAction("saveAttendance", payload, `Attendance (${attDate})`);
        patchLocalAttendance(null);
        saveBtn.disabled = false;
        saveBtn.textContent = `Save Attendance (${students.length})`;
        showToast(`Saved ${records.length} attendance record(s) offline. Will sync when online.`);
        return;
      }

      try {
        const res = await callGas("saveAttendance", payload);
        patchLocalAttendance(res);
        state.lastSyncTime = nowIso;
        state.lastAttFullSyncAt = Date.now();
        saveWebCache();
        setSyncBadge("Cloud Synchronized", "success");
        if (res && res.hasConflicts) {
          showToast("Attendance saved with conflict resolution; refreshing latest.");
          await refreshAllData(true, true);
        } else {
          showToast(`Saved attendance for ${records.length} student(s) in Google Sheets.`);
          renderAttendance(el);
        }
      } catch (err) {
        showToast("Save failed: " + err.message);
        saveBtn.disabled = false;
        saveBtn.textContent = `Save Attendance (${students.length})`;
      }
    });
  }
}

// 7. AUDIT LOGS
function renderAuditLogs(el) {
  el.innerHTML = `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Attendance Audit Logs (${state.auditLogs.length})</h2>
          <p class="card-sub">Immutable record of attendance edits across Android devices and web portal.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Student</th><th>Change</th><th>Edited By</th><th>Timestamp</th><th>Reason</th></tr></thead>
          <tbody>
            ${
              state.auditLogs.length === 0
                ? `<tr><td colspan="6">No correction audit logs recorded.</td></tr>`
                : state.auditLogs
                    .slice()
                    .reverse()
                    .map(
                      (l) => `<tr>
                      <td>${esc(l.AttendanceDate)}</td>
                      <td>${esc(l.StudentID)}</td>
                      <td><strong>${esc(l.PreviousStatus)} &rarr; ${esc(l.NewStatus)}</strong></td>
                      <td>${esc(l.EditedBy)}</td>
                      <td>${esc((l.EditedAt || "").slice(0, 19).replace("T", " "))}</td>
                      <td>${esc(l.Reason)}</td>
                    </tr>`
                    )
                    .join("")
            }
          </tbody>
        </table>
      </div>
    </section>
  `;
}

// 8. DAILY REPORT (Canonical Website Roster — Guaranteed Identical Names with Present/Absent List)
let dailyRepDate = todayStr();
let dailyRepSec = "ALL";
let dailyRepStatus = "ALL";
let dailyRepSearch = "";

function renderDailyReport(el) {
  const normDate = normalizeDateStr(dailyRepDate) || todayStr();
  dailyRepDate = normDate;

  const allRows = buildPresentAbsentList(normDate, {
    statusFilter: "ALL",
    sectionFilter: dailyRepSec === "ALL" ? "" : dailyRepSec,
    search: dailyRepSearch
  });

  const pCnt = allRows.filter((r) => r.status === "P").length;
  const aCnt = allRows.filter((r) => r.status === "A").length;
  const lCnt = allRows.filter((r) => r.status === "L").length;
  const uCnt = allRows.filter((r) => r.status === "UNMARKED").length;
  const mCnt = allRows.filter((r) => r.status !== "UNMARKED").length;

  const rows =
    dailyRepStatus === "ALL"
      ? allRows
      : allRows.filter((r) => (dailyRepStatus === "MARKED" ? r.status !== "UNMARKED" : r.status === dailyRepStatus));

  const headers = ["Student ID", "Student Name", "Course", "Section Name", "Section ID", "Status", "Teacher ID", "Remarks"];
  const exportRows = rows.map((r) => [
    r.studentId,
    r.studentName,
    r.courseName || "-",
    r.sectionName || "-",
    r.sectionId || "-",
    formatStatusLabel(r.status),
    r.teacherId || "-",
    r.remarks || ""
  ]);

  el.innerHTML = `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Daily Attendance Report (${esc(normDate)})</h2>
          <p class="card-sub">Showing ${rows.length} student(s) &bull; Uses canonical website roster so student names always match Present/Absent lists.</p>
        </div>
        <div class="toolbar no-print">
          <button type="button" id="dr-xlsx" class="btn-primary">Download Excel (.xlsx)</button>
          <button type="button" id="dr-print" class="btn-secondary">Print / PDF</button>
        </div>
      </div>

      <div class="chip-row no-print" style="margin-bottom:12px;">
        ${[
          ["ALL", `All (${allRows.length})`],
          ["P", `Present (${pCnt})`],
          ["A", `Absent (${aCnt})`],
          ["L", `Leave (${lCnt})`],
          ["MARKED", `Marked Only (${mCnt})`],
          ["UNMARKED", `Unmarked (${uCnt})`]
        ]
          .map(
            ([k, lbl]) =>
              `<button type="button" class="chip ${dailyRepStatus === k ? "active" : ""}" data-drf="${k}">${lbl}</button>`
          )
          .join("")}
      </div>

      <div class="filter-bar no-print">
        <div class="field-group"><label>Date</label><input type="date" id="dr-date" value="${esc(normDate)}" /></div>
        <div class="field-group">
          <label>Section</label>
          <select id="dr-sec">
            <option value="ALL">All Sections</option>
            ${state.sections.map((s) => `<option value="${esc(s.SectionID)}" ${idKey(dailyRepSec) === idKey(s.SectionID) ? "selected" : ""}>${esc(s.CourseName)} - ${esc(s.SectionName)}</option>`).join("")}
          </select>
        </div>
        <div class="field-group">
          <label>Search Student</label>
          <input type="text" id="dr-search" value="${esc(dailyRepSearch)}" placeholder="Student name or ID..." />
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead><tr><th>Student ID</th><th>Student Name</th><th>Course</th><th>Section Name</th><th>Status</th><th>Teacher ID</th><th>Remarks</th></tr></thead>
          <tbody>
            ${
              rows.length === 0
                ? `<tr><td colspan="7">No matching records found for ${esc(normDate)}.</td></tr>`
                : rows
                    .map(
                      (r) => `<tr>
                      <td>${esc(r.studentId)}</td>
                      <td><strong>${esc(r.studentName)}</strong></td>
                      <td>${esc(r.courseName || "-")}</td>
                      <td>${esc(r.sectionName || "-")} <small>(${esc(r.sectionId)})</small></td>
                      <td>${statusPillHtml(r.status)}</td>
                      <td>${esc(r.teacherId || "-")}</td>
                      <td>${esc(r.remarks || "-")}</td>
                    </tr>`
                    )
                    .join("")
            }
          </tbody>
        </table>
      </div>
    </section>
  `;

  el.querySelectorAll("[data-drf]").forEach((btn) =>
    btn.addEventListener("click", () => {
      dailyRepStatus = btn.dataset.drf;
      renderDailyReport(el);
    })
  );
  document.getElementById("dr-date").addEventListener("change", (e) => {
    dailyRepDate = normalizeDateStr(e.target.value) || todayStr();
    renderDailyReport(el);
  });
  document.getElementById("dr-sec").addEventListener("change", (e) => {
    dailyRepSec = e.target.value;
    renderDailyReport(el);
  });
  document.getElementById("dr-search").addEventListener("input", (e) => {
    dailyRepSearch = e.target.value;
    renderDailyReport(el);
  });
  document.getElementById("dr-xlsx").addEventListener("click", () => {
    const tag = dailyRepStatus === "ALL" ? "All" : formatStatusLabel(dailyRepStatus);
    downloadExcelXlsx(`Daily_Report_${tag}_${normDate}`, `Daily_${tag}_${normDate}`, headers, exportRows);
  });
  document.getElementById("dr-print").addEventListener("click", () => {
    triggerPrintReport(`Daily Attendance Report (${formatStatusLabel(dailyRepStatus)}) — ${normDate}`);
  });
}

// 9. MONTHLY REPORT (January - December Month Names!)
const nowD = new Date();
let monYear = nowD.getFullYear();
let monMonth = nowD.getMonth() + 1;
let monSec = "ALL";
let monMarkedByTeacher = "ALL";
let monMarkedOnly = false;
let monTab = "MATRIX"; // MATRIX | BATCH | TEACHER_LOG

function renderMonthlyReport(el) {
  const mName = monthName(monMonth);
  const activeSections = state.sections.filter((s) => isActiveStatus(s.Status));
  const markerOptions = buildAvailableMonthlyMarkers(monYear, monMonth);

  const { daysCount, rows, markedDaysCount } = buildMonthlyMatrix(monYear, monMonth, {
    sectionFilter: monSec,
    markedByTeacherId: monMarkedByTeacher,
    markedBatchesOnly: monMarkedOnly
  });
  const batchRowsAll = buildBatchMonthlySummary(monYear, monMonth, {
    sectionFilter: monSec,
    markedByTeacherId: monMarkedByTeacher,
    markedOnly: monMarkedOnly
  });
  const classroomLogs = buildMonthlyTeacherClassroomLogs(monYear, monMonth, {
    sectionFilter: monSec,
    markedByTeacherId: monMarkedByTeacher
  });
  const dateTeacherBadges = [...classroomLogs].sort(
    (a, b) => a.date.localeCompare(b.date) || a.sectionName.localeCompare(b.sectionName)
  );

  const totalPresent = rows.reduce((s, r) => s + r.present, 0);
  const totalAbsent = rows.reduce((s, r) => s + r.absent, 0);
  const totalLeave = rows.reduce((s, r) => s + r.leave, 0);
  const totalWorking = totalPresent + totalAbsent + totalLeave;
  const overallPct = totalWorking > 0 ? Math.round((totalPresent / totalWorking) * 1000) / 10 : 0;

  const dayCols = Array.from({ length: daysCount }, (_, i) => String(i + 1));
  let exportHeaders = [];
  let exportRows = [];
  if (monTab === "BATCH") {
    exportHeaders = ["SectionID", "Batch", "MarkedByTeacher", "Students", "MarkedDays", "Working", "Present", "Absent", "Leave", "Pct%", "Date->Teacher Log"];
    exportRows = batchRowsAll.map((b) => [
      b.sectionId,
      `${b.courseName} - ${b.sectionName}`,
      b.teacherNames,
      String(b.totalStudents),
      String(b.markedDays),
      String(b.working),
      String(b.present),
      String(b.absent),
      String(b.leave),
      `${b.pct}%`,
      b.dateTeacherLog || "-"
    ]);
  } else if (monTab === "TEACHER_LOG") {
    exportHeaders = ["Date", "SectionID", "Course", "Batch", "TeacherName", "TeacherID", "Marked", "Present", "Absent", "Leave", "Pct%"];
    exportRows = classroomLogs.map((r) => [
      r.date,
      r.sectionId,
      r.courseName,
      r.sectionName,
      r.teacherName,
      r.teacherId,
      String(r.markedStudents),
      String(r.presentCount),
      String(r.absentCount),
      String(r.leaveCount),
      `${r.pct}%`
    ]);
  } else {
    exportHeaders = ["StudentID", "StudentName", ...dayCols, "Working", "Present", "Absent", "Leave", "Pct%"];
    exportRows = rows.map((r) => [
      r.studentId,
      r.studentName,
      ...dayCols.map((d) => r.days[Number(d)] || "-"),
      String(r.working),
      String(r.present),
      String(r.absent),
      String(r.leave),
      `${r.pct}%`
    ]);
  }

  el.innerHTML = `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Monthly Attendance Report — ${mName} ${monYear} (${daysCount} Days)</h2>
          <p class="card-sub">${rows.length} student(s) • Only marked days count (unmarked days excluded; updates move to new teacher)</p>
        </div>
        <div class="toolbar no-print">
          <button type="button" id="mr-xlsx" class="btn-primary">Download Excel (.xlsx)</button>
          <button type="button" id="mr-print" class="btn-secondary">Print / PDF</button>
        </div>
      </div>

      <div class="filter-bar no-print">
        <div class="field-group">
          <label>Year</label>
          <input type="number" id="mr-year" min="2020" max="2099" value="${monYear}" />
        </div>
        <div class="field-group">
          <label>Month (January – December)</label>
          <select id="mr-month">
            ${MONTH_NAMES.map((name, idx) => `<option value="${idx + 1}" ${monMonth === idx + 1 ? "selected" : ""}>${name}</option>`).join("")}
          </select>
        </div>
        <div class="field-group">
          <label>Batch / Section</label>
          <select id="mr-sec">
            <option value="ALL">All Sections</option>
            ${activeSections.map((s) => `<option value="${esc(s.SectionID)}" ${idKey(monSec) === idKey(s.SectionID) ? "selected" : ""}>${esc(s.CourseName)} - ${esc(s.SectionName)}</option>`).join("")}
          </select>
        </div>
        <div class="field-group">
          <label>Marked By Teacher</label>
          <select id="mr-teacher">
            <option value="ALL">All Teachers (All Marked Dates)</option>
            ${markerOptions.map((m) => `<option value="${esc(m.teacherId)}" ${idKey(monMarkedByTeacher) === idKey(m.teacherId) ? "selected" : ""}>${esc(m.displayName)}</option>`).join("")}
          </select>
        </div>
      </div>

      <div class="tab-row no-print" style="flex-wrap:wrap; align-items:center; justify-content:space-between; margin-bottom:12px;">
        <div class="chip-row">
          <button type="button" class="chip mr-tab-btn ${monTab === "MATRIX" ? "active" : ""}" data-tab="MATRIX">Student Matrix (${rows.length})</button>
          <button type="button" class="chip mr-tab-btn ${monTab === "BATCH" ? "active" : ""}" data-tab="BATCH">Batch Summary (${batchRowsAll.length})</button>
          <button type="button" class="chip mr-tab-btn ${monTab === "TEACHER_LOG" ? "active" : ""}" data-tab="TEACHER_LOG">Classroom Log (${classroomLogs.length})</button>
        </div>
        <button type="button" id="mr-marked-only" class="chip ${monMarkedOnly ? "active" : ""}">
          ${monMarkedOnly ? "✓ Marked Batches Only" : "Marked Batches Only"}
        </button>
      </div>

      <div class="summary-strip">
        <span class="pill pill-info">Marked Days: ${markedDaysCount}</span>
        <span class="pill">Working Marks: ${totalWorking}</span>
        <span class="pill pill-success">Present: ${totalPresent}</span>
        <span class="pill pill-danger">Absent: ${totalAbsent}</span>
        ${totalLeave > 0 ? `<span class="pill pill-warn">Leave: ${totalLeave}</span>` : ""}
        <span class="pill pill-info">Attendance: ${overallPct}%</span>
      </div>

      ${
        monTab === "BATCH"
          ? `<div class="table-wrap">
              <table>
                <thead>
                  <tr><th>Batch / Section</th><th>Marked By Teacher</th><th>Date &rarr; Teacher</th><th>Students</th><th>Marked Days</th><th>Working</th><th>P</th><th>A</th><th>L</th><th>%</th></tr>
                </thead>
                <tbody>
                  ${
                    batchRowsAll.length === 0
                      ? `<tr><td colspan="10">No batch summary records for ${mName} ${monYear}.</td></tr>`
                      : batchRowsAll
                          .map(
                            (b) => `<tr>
                            <td><strong>${esc(b.courseName)} - ${esc(b.sectionName)}</strong><br/><small>${esc(b.sectionId)}</small></td>
                            <td>${esc(b.teacherNames)}</td>
                            <td class="wrap-cell"><small>${esc(b.dateTeacherLog || "-")}</small></td>
                            <td>${b.totalStudents}</td>
                            <td>${b.markedDays}</td>
                            <td>${b.working}</td>
                            <td>${b.present}</td>
                            <td>${b.absent}</td>
                            <td>${b.leave}</td>
                            <td><strong>${b.pct}%</strong></td>
                          </tr>`
                          )
                          .join("")
                  }
                </tbody>
              </table>
            </div>`
          : monTab === "TEACHER_LOG"
            ? `<div class="table-wrap">
                <table>
                  <thead>
                    <tr><th>Date</th><th>Course - Batch</th><th>Marked By Teacher</th><th>Marked</th><th>P</th><th>A</th><th>L</th><th>%</th></tr>
                  </thead>
                  <tbody>
                    ${
                      classroomLogs.length === 0
                        ? `<tr><td colspan="8">No marked classroom sessions found for ${mName} ${monYear}.</td></tr>`
                        : classroomLogs
                            .map(
                              (r) => `<tr>
                              <td><strong>${esc(r.date)}</strong></td>
                              <td><strong>${esc(r.courseName)} - ${esc(r.sectionName)}</strong><br/><small>${esc(r.sectionId)}</small></td>
                              <td><strong>${esc(r.teacherName)}</strong><br/><small>${esc(r.teacherId)}</small></td>
                              <td>${r.markedStudents}</td>
                              <td>${r.presentCount}</td>
                              <td>${r.absentCount}</td>
                              <td>${r.leaveCount}</td>
                              <td><strong>${r.pct}%</strong></td>
                            </tr>`
                            )
                            .join("")
                    }
                  </tbody>
                </table>
              </div>`
            : `${
                dateTeacherBadges.length > 0
                  ? `<div class="chip-row" style="margin-bottom:10px; flex-wrap:wrap;">
                      ${dateTeacherBadges
                        .map(
                          (entry) =>
                            `<span class="pill pill-info">${esc(String(entry.dayOfMonth).padStart(2, "0"))}: ${esc(entry.teacherName)} (${esc(entry.sectionName)})</span>`
                        )
                        .join("")}
                    </div>`
                  : ""
              }
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr><th>ID</th><th>Student</th>${dayCols.map((d) => `<th>${d}</th>`).join("")}<th>Wrk</th><th>P</th><th>A</th><th>L</th><th>%</th></tr>
                  </thead>
                  <tbody>
                    ${
                      rows.length === 0
                        ? `<tr><td colspan="${daysCount + 7}">No student records for ${mName} ${monYear}.</td></tr>`
                        : rows
                            .map(
                              (r) => `<tr>
                              <td>${esc(r.studentId)}</td>
                              <td><strong>${esc(r.studentName)}</strong></td>
                              ${dayCols.map((d) => `<td>${esc(r.days[Number(d)] || "·")}</td>`).join("")}
                              <td>${r.working}</td>
                              <td>${r.present}</td>
                              <td>${r.absent}</td>
                              <td>${r.leave}</td>
                              <td><strong>${r.pct}%</strong></td>
                            </tr>`
                            )
                            .join("")
                    }
                  </tbody>
                </table>
              </div>`
      }
    </section>
  `;

  document.getElementById("mr-year").addEventListener("change", (e) => {
    const v = parseInt(e.target.value, 10);
    if (v >= 2020 && v <= 2099) {
      monYear = v;
      renderMonthlyReport(el);
    }
  });
  document.getElementById("mr-month").addEventListener("change", (e) => {
    monMonth = parseInt(e.target.value, 10);
    renderMonthlyReport(el);
  });
  document.getElementById("mr-sec").addEventListener("change", (e) => {
    monSec = e.target.value;
    renderMonthlyReport(el);
  });
  document.getElementById("mr-teacher").addEventListener("change", (e) => {
    monMarkedByTeacher = e.target.value;
    renderMonthlyReport(el);
  });
  document.getElementById("mr-marked-only").addEventListener("click", () => {
    monMarkedOnly = !monMarkedOnly;
    renderMonthlyReport(el);
  });
  el.querySelectorAll(".mr-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      monTab = btn.dataset.tab || "MATRIX";
      renderMonthlyReport(el);
    });
  });
  document.getElementById("mr-xlsx").addEventListener("click", () => {
    const suffix = monTab === "BATCH" ? "_BatchSummary" : monTab === "TEACHER_LOG" ? "_ClassroomLog" : "";
    downloadExcelXlsx(`Monthly_${mName}_${monYear}${suffix}`, `${mName}_${monYear}`, exportHeaders, exportRows);
  });
  document.getElementById("mr-print").addEventListener("click", () => {
    triggerPrintReport(`Monthly Attendance Report — ${mName} ${monYear}`);
  });
}

// 10. YEARLY & ANALYTICS REPORTS
let yearlyReportType = "Annual Attendance Report";
let yearlyDeptFilter = "ALL";
let yearlyTeacherFilter = "ALL";

function renderYearlyReports(el) {
  const lowLimit = parseFloat(state.settings.LowAttendanceLimit || "75") || 75;
  const startDate = normalizeDateStr(state.settings.AttendanceStartDate) || "2026-06-01";
  const endDate = normalizeDateStr(state.settings.AttendanceEndDate) || "2027-05-31";
  const today = todayStr();

  const types = [
    "Annual Attendance Report",
    "Teacher / Department Yearly Report",
    "Department-wise Yearly Report",
    "Section-wise Report",
    `Below ${lowLimit}% Report`,
    "Teacher-wise Submission Report",
    "Pending Attendance Report",
    "Monthly Comparison Report"
  ];

  const activeTeachers = state.teachers
    .filter((t) => !isDeletedStatus(t.Status))
    .sort((a, b) => String(a.TeacherName || "").localeCompare(String(b.TeacherName || "")));
  const departments = getAvailableDepartments();
  const allowedSecKeys = resolveFilteredSectionKeys({
    departmentFilter: yearlyDeptFilter,
    teacherFilter: yearlyTeacherFilter
  });
  const deptNorm = yearlyDeptFilter !== "ALL" ? yearlyDeptFilter.toLowerCase() : "";
  const tchKey = yearlyTeacherFilter !== "ALL" ? idKey(yearlyTeacherFilter) : "";

  let headers = [];
  let rows = [];
  const dedupedAtt = dedupeAttendanceList(state.attendance);
  const inRange = dedupedAtt.filter((a) => a.AttendanceDate >= startDate && a.AttendanceDate <= endDate);

  const filteredStudents = state.students.filter((st) => {
    if (!isActiveStatus(st.Status)) return false;
    if (!allowedSecKeys) return true;
    const sk = idKey(st.SectionID);
    return (
      allowedSecKeys.has(sk) ||
      (deptNorm && !tchKey && String(st.Course ?? "").trim().toLowerCase() === deptNorm)
    );
  });

  if (yearlyReportType === "Annual Attendance Report" || yearlyReportType.startsWith("Below")) {
    headers = ["StudentID", "StudentName", "Section", "Working", "Present", "Absent", "Leave", "Pct%"];
    const allAnnual = filteredStudents.map((st) => {
      const recs = inRange.filter(
        (a) => idKey(a.StudentID) === idKey(st.StudentID) && (a.Status === "P" || a.Status === "A" || a.Status === "L")
      );
      const p = recs.filter((r) => r.Status === "P").length;
      const ab = recs.filter((r) => r.Status === "A").length;
      const l = recs.filter((r) => r.Status === "L").length;
      const w = p + ab + l;
      const pct = w > 0 ? Math.round((p / w) * 1000) / 10 : 0;
      return { st, w, p, ab, l, pct };
    });
    const list = yearlyReportType.startsWith("Below") ? allAnnual.filter((x) => x.w > 0 && x.pct < lowLimit) : allAnnual;
    rows = list.map((x) => [x.st.StudentID, x.st.StudentName, x.st.SectionID, String(x.w), String(x.p), String(x.ab), String(x.l), `${x.pct}%`]);
  } else if (yearlyReportType === "Teacher / Department Yearly Report") {
    headers = ["TeacherName", "Department", "TeacherID", "Batches", "Students", "MarkedDays", "Working", "Present", "Absent", "Leave", "Pct%"];
    const tdRows = buildPeriodTeacherDeptSummary(startDate, endDate, {
      departmentFilter: yearlyDeptFilter,
      teacherFilter: yearlyTeacherFilter
    });
    rows = tdRows.map((r) => [
      r.teacherName,
      r.department,
      r.teacherId,
      r.sectionNames,
      String(r.totalStudents),
      String(r.markedDays),
      String(r.working),
      String(r.present),
      String(r.absent),
      String(r.leave),
      `${r.pct}%`
    ]);
  } else if (yearlyReportType === "Department-wise Yearly Report") {
    headers = ["Department", "Teachers", "Sections", "Students", "MarkedDays", "Working", "Present", "Absent", "Leave", "Pct%"];
    const dRows = buildPeriodDepartmentSummary(startDate, endDate, { departmentFilter: yearlyDeptFilter });
    rows = dRows.map((r) => [
      r.department,
      String(r.teachersCount),
      String(r.sectionsCount),
      String(r.studentsCount),
      String(r.markedDays),
      String(r.working),
      String(r.present),
      String(r.absent),
      String(r.leave),
      `${r.pct}%`
    ]);
  } else if (yearlyReportType === "Section-wise Report") {
    headers = ["SectionID", "Course", "Section", "Students", "Working", "Present", "Absent", "Leave", "Pct%"];
    rows = state.sections
      .filter((s) => isActiveStatus(s.Status) && (!allowedSecKeys || allowedSecKeys.has(idKey(s.SectionID))))
      .map((sec) => {
        const sk = idKey(sec.SectionID);
        const cnt = state.students.filter((st) => isActiveStatus(st.Status) && idKey(st.SectionID) === sk).length;
        const recs = inRange.filter((a) => idKey(a.SectionID) === sk && (a.Status === "P" || a.Status === "A" || a.Status === "L"));
        const p = recs.filter((r) => r.Status === "P").length;
        const ab = recs.filter((r) => r.Status === "A").length;
        const l = recs.filter((r) => r.Status === "L").length;
        const w = p + ab + l;
        const pct = w > 0 ? Math.round((p / w) * 1000) / 10 : 0;
        return [sec.SectionID, sec.CourseName, sec.SectionName, String(cnt), String(w), String(p), String(ab), String(l), `${pct}%`];
      });
  } else if (yearlyReportType === "Teacher-wise Submission Report") {
    headers = ["TeacherID", "TeacherName", "Department", "Sections", "TodayRecords", "AllTimeRecords"];
    rows = activeTeachers
      .filter((t) => (!tchKey || idKey(t.TeacherID) === tchKey) && (!deptNorm || String(t.Department || "").trim().toLowerCase() === deptNorm))
      .map((t) => {
        const tk = idKey(t.TeacherID);
        const sc = state.teacherAssignments.filter((ta) => idKey(ta.TeacherID) === tk && isActiveStatus(ta.Status)).length;
        const all = dedupedAtt.filter((a) => idKey(a.TeacherID) === tk && (a.Status === "P" || a.Status === "A" || a.Status === "L"));
        const td = all.filter((a) => a.AttendanceDate === today).length;
        return [t.TeacherID, t.TeacherName, t.Department || "General", String(sc), String(td), String(all.length)];
      });
  } else if (yearlyReportType === "Pending Attendance Report") {
    headers = ["SectionID", "Course", "Section", "Students", "Date"];
    const markedSecs = new Set(
      dedupedAtt.filter((a) => a.AttendanceDate === today && (a.Status === "P" || a.Status === "A" || a.Status === "L")).map((a) => idKey(a.SectionID))
    );
    rows = state.sections
      .filter((sec) => isActiveStatus(sec.Status) && (!allowedSecKeys || allowedSecKeys.has(idKey(sec.SectionID))) && !markedSecs.has(idKey(sec.SectionID)))
      .map((sec) => [sec.SectionID, sec.CourseName, sec.SectionName, String(sec.TotalStudents || 0), today]);
  } else {
    headers = ["Month", "Working", "Present", "Absent", "Leave", "Pct%"];
    const stuKeySet = new Set(filteredStudents.map((s) => idKey(s.StudentID)));
    const groups = new Map();
    for (const a of dedupedAtt) {
      if (allowedSecKeys && !stuKeySet.has(idKey(a.StudentID))) continue;
      if (a.Status !== "P" && a.Status !== "A" && a.Status !== "L") continue;
      const ym = (a.AttendanceDate || "").slice(0, 7);
      if (ym.length < 7) continue;
      if (!groups.has(ym)) groups.set(ym, []);
      groups.get(ym).push(a);
    }
    rows = [...groups.keys()].sort().map((ym) => {
      const recs = groups.get(ym);
      const p = recs.filter((r) => r.Status === "P").length;
      const ab = recs.filter((r) => r.Status === "A").length;
      const l = recs.filter((r) => r.Status === "L").length;
      const w = p + ab + l;
      const pct = w > 0 ? Math.round((p / w) * 1000) / 10 : 0;
      return [formatYearMonthName(ym), String(w), String(p), String(ab), String(l), `${pct}%`];
    });
  }

  el.innerHTML = `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">${esc(yearlyReportType)}</h2>
          <p class="card-sub">Academic Year ${esc(state.settings.AcademicYear || "2026-2027")} (${esc(startDate)} to ${esc(endDate)}) • Unmarked days excluded from Working & %</p>
        </div>
        <div class="toolbar no-print">
          <button type="button" id="yr-xlsx" class="btn-primary">Download Excel (.xlsx)</button>
          <button type="button" id="yr-print" class="btn-secondary">Print / PDF</button>
        </div>
      </div>
      <div class="filter-bar no-print">
        <div class="field-group">
          <label>Select Report Type</label>
          <select id="yr-type-sel">
            ${types.map((t) => `<option value="${esc(t)}" ${yearlyReportType === t ? "selected" : ""}>${esc(t)}</option>`).join("")}
          </select>
        </div>
        <div class="field-group">
          <label>Department</label>
          <select id="yr-dept-sel">
            <option value="ALL">All Departments</option>
            ${departments.map((d) => `<option value="${esc(d)}" ${yearlyDeptFilter.toLowerCase() === d.toLowerCase() ? "selected" : ""}>${esc(d)}</option>`).join("")}
          </select>
        </div>
        <div class="field-group">
          <label>Teacher (Department)</label>
          <select id="yr-tch-sel">
            <option value="ALL">All Teachers</option>
            ${activeTeachers.map((t) => `<option value="${esc(t.TeacherID)}" ${idKey(yearlyTeacherFilter) === idKey(t.TeacherID) ? "selected" : ""}>${esc(t.TeacherName)} (${esc(t.Department || "General")})</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
          <tbody>
            ${
              rows.length === 0
                ? `<tr><td colspan="${headers.length}">No matching records.</td></tr>`
                : rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")
            }
          </tbody>
        </table>
      </div>
    </section>
  `;

  document.getElementById("yr-type-sel").addEventListener("change", (e) => {
    yearlyReportType = e.target.value;
    renderYearlyReports(el);
  });
  document.getElementById("yr-dept-sel").addEventListener("change", (e) => {
    yearlyDeptFilter = e.target.value;
    renderYearlyReports(el);
  });
  document.getElementById("yr-tch-sel").addEventListener("change", (e) => {
    yearlyTeacherFilter = e.target.value;
    renderYearlyReports(el);
  });
  document.getElementById("yr-xlsx").addEventListener("click", () => {
    downloadExcelXlsx(yearlyReportType, yearlyReportType, headers, rows);
  });
  document.getElementById("yr-print").addEventListener("click", () => {
    triggerPrintReport(`${yearlyReportType} (${startDate} to ${endDate})`);
  });
}

// 11. DEVICE MANAGEMENT
function renderDevices(el) {
  el.innerHTML = `
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Registered Devices (${state.devices.length})</h2>
          <p class="card-sub">Revoke or reactivate Android mobile devices and browser terminals.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Device Name</th><th>Device ID</th><th>User</th><th>Last Active</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${
              state.devices.length === 0
                ? `<tr><td colspan="6">No devices registered yet.</td></tr>`
                : state.devices
                    .map(
                      (d) => `<tr>
                      <td><strong>${esc(d.DeviceName)}</strong></td>
                      <td>${esc(d.DeviceID)}</td>
                      <td>${esc(d.UserRole)} (${esc(d.UserID)})</td>
                      <td>${esc((d.LastActive || "").slice(0, 19).replace("T", " "))}</td>
                      <td><span class="pill ${d.DeviceStatus === "ACTIVE" ? "pill-success" : "pill-danger"}">${esc(d.DeviceStatus)}</span></td>
                      <td><button type="button" class="btn-ghost-sm dev-toggle-btn" data-id="${esc(d.DeviceID)}" data-active="${d.DeviceStatus === "ACTIVE" ? "1" : "0"}">${d.DeviceStatus === "ACTIVE" ? "Deactivate" : "Activate"}</button></td>
                    </tr>`
                    )
                    .join("")
            }
          </tbody>
        </table>
      </div>
    </section>
  `;

  el.querySelectorAll(".dev-toggle-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const action = btn.dataset.active === "1" ? "deactivateDevice" : "activateDevice";
      try {
        await callGas(action, { deviceId: btn.dataset.id });
        showToast("Device status updated.");
        await refreshAllData(true);
      } catch (err) {
        showToast("Error: " + err.message);
      }
    });
  });
}

// 13. PASSWORD MANAGEMENT
function renderPasswords(el) {
  el.innerHTML = `
    <div class="two-col-grid">
      <section class="card">
        <h2 class="card-title">Change Administrator Password</h2>
        <p class="card-sub" style="margin-bottom:14px;">Updates the shared Admin password in Google Sheets (applies to both Website and Android App).</p>
        <form id="chg-admin-pwd-form" class="form-stack">
          <div class="field-group"><label>Current Admin Password</label><input type="password" id="adm-cur-pwd" required /></div>
          <div class="field-group"><label>New Admin Password (min 6 chars)</label><input type="password" id="adm-new-pwd" required minlength="6" /></div>
          <button type="submit" class="btn-primary btn-lg">Update Admin Password</button>
        </form>
      </section>
      <section class="card">
        <h2 class="card-title">Reset Teacher Password</h2>
        <p class="card-sub" style="margin-bottom:14px;">Assign a new unique confidential password to a teacher account.</p>
        <form id="web-rst-tch-form" class="form-stack">
          <div class="field-group">
            <label>Select Teacher</label>
            <select id="web-rst-tch-sel">
              ${state.teachers
                .filter((t) => !isDeletedStatus(getTeacherStatus(t)))
                .map((t) => `<option value="${esc(t.TeacherID)}">${esc(t.TeacherName)} (${esc(t.TeacherID)})</option>`)
                .join("")}
            </select>
          </div>
          <div class="field-group">
            <label>New Unique Password</label>
            <div class="password-wrap">
              <input type="text" id="web-rst-tch-pwd" required minlength="6" />
              <button type="button" id="web-rst-gen" class="btn-ghost-sm">Generate</button>
            </div>
          </div>
          <button type="submit" class="btn-primary btn-lg" ${state.teachers.filter((t) => !isDeletedStatus(getTeacherStatus(t))).length === 0 ? "disabled" : ""}>Reset Teacher Password</button>
        </form>
      </section>
    </div>
  `;

  document.getElementById("chg-admin-pwd-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await callGas("changeAdminPassword", {
        currentPassword: document.getElementById("adm-cur-pwd").value,
        newPassword: document.getElementById("adm-new-pwd").value
      });
      e.target.reset();
      showToast("Admin password updated across Google Sheets and mobile sync.");
    } catch (err) {
      showToast("Error: " + err.message);
    }
  });
  document.getElementById("web-rst-gen").addEventListener("click", () => {
    document.getElementById("web-rst-tch-pwd").value = generateStrongPassword(8);
  });
  document.getElementById("web-rst-tch-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await callGas("resetTeacherPassword", {
        teacherId: document.getElementById("web-rst-tch-sel").value,
        newPassword: document.getElementById("web-rst-tch-pwd").value
      });
      document.getElementById("web-rst-tch-pwd").value = "";
      showToast("Teacher password updated.");
    } catch (err) {
      showToast("Error: " + err.message);
    }
  });
}

// 14. DATABASE, HOLIDAYS & SETTINGS
function renderDatabase(el) {
  el.innerHTML = `
    <div class="two-col-grid">
      <section class="card">
        <h2 class="card-title">Institutional Settings</h2>
        <p class="card-sub" style="margin-bottom:14px;">Connected Web App: <code>${esc(GAS_WEB_APP_URL.slice(0, 56))}...</code></p>
        <form id="settings-form" class="form-stack">
          <div class="field-group"><label>Institution Name</label><input type="text" id="set-inst" value="${esc(state.settings.InstitutionName || "GSC")}" /></div>
          <div class="field-group"><label>Academic Year</label><input type="text" id="set-ay" value="${esc(state.settings.AcademicYear || "2026-2027")}" /></div>
          <div class="form-grid">
            <div class="field-group"><label>Attendance Start Date</label><input type="date" id="set-start" value="${esc(state.settings.AttendanceStartDate || "2026-06-01")}" /></div>
            <div class="field-group"><label>Attendance End Date</label><input type="date" id="set-end" value="${esc(state.settings.AttendanceEndDate || "2027-05-31")}" /></div>
          </div>
          <div class="field-group"><label>Low Attendance Threshold (%)</label><input type="number" id="set-low" value="${esc(state.settings.LowAttendanceLimit || "75")}" /></div>
          <button type="submit" class="btn-primary btn-lg">Save Settings to Sheets</button>
        </form>
      </section>

      <section class="card form-stack">
        <div>
          <h2 class="card-title">Holidays &amp; Cloud Backups</h2>
          <p class="card-sub">Manage institutional holidays and trigger full Google Sheets backups.</p>
        </div>
        <form id="holiday-form" class="toolbar">
          <div class="field-group" style="flex:1;"><label>Date</label><input type="date" id="hol-date" required /></div>
          <div class="field-group" style="flex:1.4;"><label>Holiday Name</label><input type="text" id="hol-name" required placeholder="e.g., Republic Day" /></div>
          <button type="submit" class="btn-primary">Add Holiday</button>
        </form>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Holiday</th><th>Type</th></tr></thead>
            <tbody>
              ${
                state.holidays.length === 0
                  ? `<tr><td colspan="3">No holidays configured.</td></tr>`
                  : state.holidays.map((h) => `<tr><td>${esc(h.HolidayDate)}</td><td>${esc(h.HolidayName)}</td><td>${esc(h.HolidayType)}</td></tr>`).join("")
              }
            </tbody>
          </table>
        </div>
        <div class="toolbar">
          <button type="button" id="cloud-backup-btn" class="btn-secondary">Create Google Sheets Backup</button>
          <button type="button" id="json-backup-btn" class="btn-secondary">Download JSON Snapshot</button>
        </div>
      </section>
    </div>
  `;

  document.getElementById("settings-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await callGas("updateApplicationSettings", {
        InstitutionName: document.getElementById("set-inst").value.trim(),
        AcademicYear: document.getElementById("set-ay").value.trim(),
        AttendanceStartDate: document.getElementById("set-start").value,
        AttendanceEndDate: document.getElementById("set-end").value,
        LowAttendanceLimit: document.getElementById("set-low").value
      });
      showToast("Settings saved to Google Sheets.");
      await refreshAllData(true);
    } catch (err) {
      showToast("Error: " + err.message);
    }
  });
  document.getElementById("holiday-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await callGas("addHoliday", {
        holidayDate: document.getElementById("hol-date").value,
        holidayName: document.getElementById("hol-name").value.trim(),
        holidayType: "INSTITUTIONAL",
        remarks: ""
      });
      e.target.reset();
      showToast("Holiday added.");
      await refreshAllData(true);
    } catch (err) {
      showToast("Error: " + err.message);
    }
  });
  document.getElementById("cloud-backup-btn").addEventListener("click", async () => {
    try {
      await callGas("backupDatabase", {});
      showToast("Google Sheets backup snapshot created in Drive.");
    } catch (err) {
      showToast("Backup error: " + err.message);
    }
  });
  document.getElementById("json-backup-btn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `GSC_Backup_${todayStr()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

// ---------------- INIT & EVENT BINDING ----------------

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(THEME_KEY, theme);
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme") || "light";
  applyTheme(cur === "dark" ? "light" : "dark");
}

function enterApp() {
  document.getElementById("login-view").classList.add("hidden");
  document.getElementById("app-shell").classList.remove("hidden");
  document.getElementById("sidebar-user-meta").textContent = `${state.userName} (${state.userId})`;
  if (restoreWebCache()) {
    renderCurrentView();
    setSyncBadge("Checking Sync...", "warn");
  }
  refreshAllData(true, true);
  startRealtimePolling();
}

document.addEventListener("DOMContentLoaded", () => {
  applyTheme(localStorage.getItem(THEME_KEY) || "light");

  const netPill = document.getElementById("login-network-pill");
  const updateOnline = () => {
    if (netPill) netPill.textContent = navigator.onLine ? "Online • Ready" : "Offline";
    if (state.token) {
      if (navigator.onLine) {
        refreshAllData(true, false);
      } else {
        const qLen = getOfflineQueue().length;
        setSyncBadge("Offline", "warn", qLen > 0 ? `${qLen} change(s) pending` : "Cached mode");
      }
    }
  };
  updateOnline();
  window.addEventListener("online", updateOnline);
  window.addEventListener("offline", updateOnline);

  document.getElementById("toggle-login-pwd").addEventListener("click", () => {
    const inp = document.getElementById("admin-password-input");
    const btn = document.getElementById("toggle-login-pwd");
    const isPwd = inp.type === "password";
    inp.type = isPwd ? "text" : "password";
    btn.textContent = isPwd ? "Hide" : "Show";
  });

  document.getElementById("theme-toggle-login").addEventListener("click", toggleTheme);
  document.getElementById("theme-toggle-app").addEventListener("click", toggleTheme);

  document.getElementById("check-backend-btn").addEventListener("click", async () => {
    const note = document.getElementById("backend-status-note");
    note.textContent = "Checking Google Apps Script connection...";
    try {
      const status = await callGas("getDatabaseStatus", {}, false);
      note.textContent = `Connected: ${status.spreadsheetName || "GSC_Student_Attendance_System"} (Valid: ${status.valid ? "Yes" : "Run Initialize"})`;
    } catch (err) {
      note.textContent = "Connection error: " + err.message;
    }
  });

  document.getElementById("admin-login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const pwd = document.getElementById("admin-password-input").value;
    const errBox = document.getElementById("login-error-box");
    const btn = document.getElementById("login-submit-btn");
    errBox.classList.add("hidden");
    btn.disabled = true;
    btn.textContent = "Verifying Password...";
    try {
      const authData = await callGas(
        "loginAdmin",
        { password: pwd, deviceId: state.deviceId, deviceName: "GSC Admin Web Portal", appVersion: "1.0-web" },
        false
      );
      saveSession(authData);
      document.getElementById("admin-password-input").value = "";
      enterApp();
    } catch (err) {
      errBox.textContent = err.message || "Invalid Admin password.";
      errBox.classList.remove("hidden");
    } finally {
      btn.disabled = false;
      btn.textContent = "Sign In to Admin Portal";
    }
  });

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => navigateTo(btn.dataset.view));
  });

  document.getElementById("mobile-menu-btn").addEventListener("click", () => {
    document.getElementById("sidebar").classList.toggle("open");
  });

  document.getElementById("refresh-data-btn").addEventListener("click", () => refreshAllData(false, true));

  document.getElementById("logout-btn").addEventListener("click", async () => {
    try {
      await callGas("logoutUser", {});
    } catch {
      // ignore network error on logout
    }
    handleForceLogout("Signed out safely.");
  });

  document.getElementById("modal-close-btn").addEventListener("click", closeModal);
  document.getElementById("modal-backdrop").addEventListener("click", (e) => {
    if (e.target.id === "modal-backdrop") closeModal();
  });

  if (restoreSession()) {
    enterApp();
  }
});
