async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    document.getElementById("adminPanel").classList.add("hidden");
    document.getElementById("loginPanel").classList.remove("hidden");
    document.getElementById("requestsList").replaceChildren();
    document.getElementById("applicationsList").replaceChildren();
    resetLogin();
  }
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}

function escapeHTML(value) {
  return String(value || "").replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
      })[char],
  );
}

function deliveryHTML(item) {
  return (
    `<p class="form-note">Notification: ${escapeHTML(item.notificationStatus || "pending")}</p>` +
    (item.notificationStatus === "pending"
      ? `<button class="button button-secondary" type="button" data-retry-notice="${escapeHTML(item.requestId)}" data-notice-kind="${escapeHTML(item.notificationKind)}">Retry team notification</button>`
      : "")
  );
}
document
  .getElementById("adminPanel")
  .addEventListener("click", async (event) => {
    const button = event.target.closest("[data-retry-notice]");
    if (!button) return;
    button.disabled = true;
    try {
      const result = await api("/api/admin/intake-notification", {
        method: "POST",
        body: JSON.stringify({
          requestId: button.dataset.retryNotice,
          kind: button.dataset.noticeKind,
        }),
      });
      button.textContent =
        result.notificationStatus === "sent"
          ? "Notification sent"
          : "Still pending — try later";
    } catch (error) {
      button.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
function fieldsHTML(fields = {}) {
  return Object.entries(fields)
    .map(
      ([key, value]) =>
        `<dt>${escapeHTML(key)}</dt><dd>${escapeHTML(value)}</dd>`,
    )
    .join("");
}

function requestCard(item) {
  const status = item.status || "new";
  const approved = status === "approved";
  const submitted = status === "submitted";
  const denied = status === "denied";
  return `
        <article class="admin-card">
          <div class="admin-card-top">
            <div>
              <h3>${escapeHTML(item.appName || item.fields?.["App Name or Working Title"] || "Untitled app")}</h3>
              <p>${escapeHTML(item.requesterEmail || item.fields?.Email || "")}</p>
            </div>
            <span class="status-pill">${escapeHTML(status)}</span>
          </div>
          ${deliveryHTML(item)}
          ${item.approvalDelivery === "pending" ? `<p class="form-note">Decision email pending. Retry the appropriate decision button when delivery is restored.</p>` : ""}
          <details>
            <summary>View request details</summary>
            <dl class="admin-fields">${fieldsHTML(item.fields)}</dl>
          </details>
          <div class="admin-actions">
            <button class="button" data-decision="approved" data-id="${escapeHTML(item.id)}" ${submitted ? "disabled" : ""}>${approved ? "Send a new approval code" : "Approve + Send Code"}</button>
            <button class="button button-secondary" data-decision="denied" data-id="${escapeHTML(item.id)}" ${(denied && item.approvalDelivery !== "pending") || submitted ? "disabled" : ""}>${denied && item.approvalDelivery === "pending" ? "Retry decision email" : "Deny + Send Reply"}</button>
          </div>
        </article>
      `;
}

function applicationCard(item) {
  return `
        <article class="admin-card">
          <div class="admin-card-top">
            <div>
              <h3>${escapeHTML(item.appName || item.fields?.["Full Application Name"] || "Untitled app")}</h3>
              <p>${escapeHTML(item.requesterEmail || item.fields?.Email || "")}</p>
            </div>
            <span class="status-pill">${escapeHTML(item.status || "new")}</span>
          </div>
          <p class="form-note">Request ID: ${escapeHTML(item.requestId || "")}</p>
          ${deliveryHTML(item)}
          <details open>
            <summary>View application details</summary>
            <dl class="admin-fields">${fieldsHTML(item.fields)}</dl>
          </details>
        </article>
      `;
}

function analyticsMetric(label, value) {
  return `
        <article class="admin-card analytics-metric">
          <p class="eyebrow">${escapeHTML(label)}</p>
          <h3>${escapeHTML(value)}</h3>
        </article>
      `;
}

function analyticsRows(title, rows, formatter) {
  const body = rows.length
    ? rows.map(formatter).join("")
    : '<p class="form-note">No data yet.</p>';
  return `
        <article class="admin-card">
          <h3>${escapeHTML(title)}</h3>
          <div class="analytics-table">${body}</div>
        </article>
      `;
}

async function loadRequests() {
  const list = document.getElementById("requestsList");
  list.innerHTML = "<p>Loading requests...</p>";
  const data = await api("/api/admin/submissions?type=requests");
  list.innerHTML = data.items.length
    ? data.items.map(requestCard).join("")
    : "<p>No service requests yet.</p>";
}

async function loadApplications() {
  const list = document.getElementById("applicationsList");
  list.innerHTML = "<p>Loading applications...</p>";
  const data = await api("/api/admin/submissions?type=applications");
  list.innerHTML = data.items.length
    ? data.items.map(applicationCard).join("")
    : "<p>No application submissions yet.</p>";
}

async function loadAnalytics() {
  const summary = document.getElementById("analyticsSummary");
  const list = document.getElementById("analyticsList");
  summary.innerHTML = analyticsMetric("Page views, 30 days", "Loading...");
  list.innerHTML = "";
  const data = await api("/api/admin/analytics?days=30");
  summary.innerHTML = [
    analyticsMetric("Page views, 30 days", data.totals?.pageviews || 0),
    analyticsMetric("Approx. daily visitors", data.totals?.visitors || 0),
    analyticsMetric("Tracked public pages", data.pages?.length || 0),
  ].join("");
  list.innerHTML = [
    analyticsRows(
      "Top pages",
      data.pages || [],
      (page) => `
          <div class="analytics-row">
            <span>${escapeHTML(page.title || page.path)}</span>
            <span>${escapeHTML(page.path)}</span>
            <strong>${escapeHTML(page.pageviews)} views</strong>
          </div>
        `,
    ),
    analyticsRows(
      "Recent days",
      (data.daily || []).slice().reverse().slice(0, 14),
      (day) => `
          <div class="analytics-row">
            <span>${escapeHTML(day.day)}</span>
            <span>${escapeHTML(day.visitors)} visitors</span>
            <strong>${escapeHTML(day.pageviews)} views</strong>
          </div>
        `,
    ),
    analyticsRows(
      "Referrers",
      data.referrers || [],
      (item) => `
          <div class="analytics-row">
            <span>${escapeHTML(item.name)}</span>
            <span></span>
            <strong>${escapeHTML(item.count)}</strong>
          </div>
        `,
    ),
    analyticsRows(
      "Browsers",
      data.browsers || [],
      (item) => `
          <div class="analytics-row">
            <span>${escapeHTML(item.name)}</span>
            <span></span>
            <strong>${escapeHTML(item.count)}</strong>
          </div>
        `,
    ),
  ].join("");
}

async function showAdmin() {
  document.getElementById("loginPanel").classList.add("hidden");
  document.getElementById("adminPanel").classList.remove("hidden");
  await loadRequests();
}

let awaitingVerification = false;
function resetLogin() {
  awaitingVerification = false;
  const form = document.getElementById("loginForm");
  form.reset();
  form.elements.email.disabled = false;
  form.elements.code.disabled = true;
  form.elements.code.required = false;
  document.getElementById("adminCodeLabel").classList.add("hidden");
  document.getElementById("restartLogin").classList.add("hidden");
  form.querySelector('[type="submit"]').textContent = "Send sign-in code";
}
document.getElementById("restartLogin").addEventListener("click", resetLogin);
document
  .getElementById("loginForm")
  .addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const status = document.getElementById("loginStatus"),
      button = form.querySelector('[type="submit"]');
    button.disabled = true;
    status.textContent = "Checking sign-in...";
    try {
      if (!awaitingVerification) {
        await api("/api/admin/login", {
          method: "POST",
          body: JSON.stringify({ email: form.elements.email.value }),
        });
        form.elements.email.disabled = true;
        awaitingVerification = true;
        document.getElementById("adminCodeLabel").classList.remove("hidden");
        document.getElementById("restartLogin").classList.remove("hidden");
        form.elements.code.disabled = false;
        form.elements.code.required = true;
        form.elements.code.focus();
        button.textContent = "Verify & open inbox";
        status.textContent =
          "If this email is authorized, check it for a sign-in code. The code expires in 10 minutes.";
      } else {
        await api("/api/admin/intake-verify", {
          method: "POST",
          body: JSON.stringify({ code: form.elements.code.value }),
        });
        resetLogin();
        status.textContent = "";
        await showAdmin();
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

document.getElementById("logoutButton").addEventListener("click", async () => {
  await api("/api/admin/logout", { method: "POST" });
  window.location.reload();
});

document
  .querySelector(".admin-tabs")
  .addEventListener("click", async (event) => {
    const tab = event.target.dataset.tab;
    if (!tab) return;
    document
      .getElementById("requestsInbox")
      .classList.toggle("hidden", tab !== "requests");
    document
      .getElementById("applicationsInbox")
      .classList.toggle("hidden", tab !== "applications");
    document
      .getElementById("analyticsInbox")
      .classList.toggle("hidden", tab !== "analytics");
    if (tab === "requests") await loadRequests();
    if (tab === "applications") await loadApplications();
    if (tab === "analytics") await loadAnalytics();
  });

document
  .getElementById("requestsList")
  .addEventListener("click", async (event) => {
    const button = event.target.closest("[data-decision]");
    if (!button) return;
    button.disabled = true;
    button.textContent = "Sending...";
    try {
      const result = await api("/api/admin/decision", {
        method: "POST",
        body: JSON.stringify({
          id: button.dataset.id,
          decision: button.dataset.decision,
        }),
      });
      await loadRequests();
      alert(result.message || "Decision saved.");
    } catch (error) {
      alert(error.message);
      await loadRequests();
    }
  });

api("/api/admin/submissions?type=requests")
  .then(showAdmin)
  .catch(() => {});
