(() => {
  const sensitiveName = (name) =>
    /password|passwd|credential|secret|token|private.?key|recovery.?code|verification.?code|review.?username|review.?login/i.test(
      String(name || ""),
    );
  const obviousSecret = (value) =>
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:sk-proj-|sk_live_|ghp_)[A-Za-z0-9_-]{12,}|\b(?:password|passwd|contrase(?:ñ|n)a|verification code|2fa code)\s*[:=]\s*\S{3,}|https?:\/\/[^\s/]+:[^\s/]+@/i.test(
      value,
    );
  function clean(value) {
    if (Array.isArray(value))
      return value.map(clean).filter((item) => item !== null);
    if (value && typeof value === "object") {
      if (sensitiveName(value.name) || sensitiveName(value.label)) return null;
      const result = {};
      for (const [key, item] of Object.entries(value))
        if (!sensitiveName(key)) result[key] = clean(item);
      return result;
    }
    return typeof value === "string" && obviousSecret(value)
      ? "[Sensitive content omitted — use App Store Connect]"
      : value;
  }
  window.ADCWorksheetPrivacy = { clean, sensitiveName };
})();
