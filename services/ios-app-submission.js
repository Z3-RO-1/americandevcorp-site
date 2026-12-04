(() => {
  let requestKey = crypto.randomUUID(),
    intakeToken = "",
    requestId = "";
  function formToObject(form) {
    return Object.fromEntries(
      [...new FormData(form)]
        .map(([key, value]) => [key, String(value).trim()])
        .filter(([, value]) => value),
    );
  }
  async function postJSON(url, payload) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(
        data.error || "The intake is temporarily unavailable. Please retry.",
      );
    return data;
  }
  function showSuccess(title, message) {
    document.querySelector("#successWall h1").textContent = title;
    document.querySelector("#successWall .lead").textContent = message;
    document.getElementById("successWall").classList.remove("hidden");
    document.body.classList.add("has-success-wall");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function submit(event, statusID, action) {
    event.preventDefault();
    const form = event.currentTarget,
      button = form.querySelector('[type="submit"]'),
      status = document.getElementById(statusID);
    button.disabled = true;
    status.textContent = "Please wait...";
    try {
      await action(form, status);
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }
  document.getElementById("requestForm").addEventListener("submit", (event) =>
    submit(event, "requestStatus", async (form) => {
      const result = await postJSON("/api/intake/request", {
        ...formToObject(form),
        submissionKey: requestKey,
      });
      form.reset();
      requestKey = crypto.randomUUID();
      showSuccess(
        "Your service request is saved.",
        `Reference: ${result.id}. ${result.notificationStatus === "sent" ? "The team has been notified." : "Team notification is pending; your request is safely saved."} ADC will review it and contact you about next steps.`,
      );
    }),
  );
  const reference = new URLSearchParams(location.search).get("request");
  if (reference && /^req_[a-f0-9-]{36,64}$/.test(reference))
    document.getElementById("codeForm").elements.requestId.value = reference;
  document.getElementById("codeForm").addEventListener("submit", (event) =>
    submit(event, "codeStatus", async (form, status) => {
      intakeToken = "";
      requestId = "";
      document.getElementById("applicationIntake").classList.add("hidden");
      const result = await postJSON("/api/intake/code", formToObject(form));
      intakeToken = result.intakeToken;
      requestId = result.requestId;
      const application = document.getElementById("applicationIntake"),
        applicationForm = document.getElementById("applicationForm");
      applicationForm.reset();
      for (const [key, value] of Object.entries(result.prefill || {}))
        if (applicationForm.elements.namedItem(key))
          applicationForm.elements.namedItem(key).value = value;
      form.elements.code.value = "";
      application.classList.remove("hidden");
      status.textContent =
        "Approval verified. Complete the metadata intake below.";
      document.getElementById("intakeSessionStatus").textContent =
        "This intake session lasts 45 minutes and stays in this tab only. If it expires or you close the tab, ask ADC to send a new approval code.";
      application.scrollIntoView({ behavior: "smooth", block: "start" });
    }),
  );
  document
    .getElementById("applicationForm")
    .addEventListener("submit", (event) =>
      submit(event, "applicationStatus", async (form) => {
        if (!intakeToken)
          throw new Error("Open a new approval email to continue.");
        const result = await postJSON("/api/intake/application", {
          requestId,
          intakeToken,
          fields: formToObject(form),
        });
        form.reset();
        document.getElementById("codeForm").reset();
        intakeToken = "";
        requestId = "";
        showSuccess(
          "Your application details are saved.",
          `Reference: ${result.id}. ${result.notificationStatus === "sent" ? "The team has been notified." : "Team notification is pending; your details are safely saved."} Put demo credentials directly in App Store Connect, never in intake notes or email.`,
        );
      }),
    );
})();
