import { sharedDirectoryBusiness } from "./market-directory.mjs";

const website = "https://americandevcorp.com";
const appStore = "https://apps.apple.com/us/app/the-market-directory/id6773544566";
const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);

export function storefrontPreview(requestURL, listing) {
  const request = new URL(requestURL);
  const title = listing?.name || "Storefront unavailable";
  const location = listing ? [listing.city,listing.state].filter(Boolean).join(", ") : "";
  const details = listing ? [listing.category,location].filter(Boolean).join(" | ") : "This listing is no longer public or could not be found.";
  const canonical = new URL("/business-directory/", website);
  if (listing) {
    canonical.searchParams.set("storefront",listing.name);
    canonical.searchParams.set("business_id",listing.id);
    for (const key of ["product_id","product"]) {
      const value = request.searchParams.get(key);
      if (value && value.length <= 300 && !listing.restricted) {
        canonical.searchParams.set(key,value);
      }
    }
  }
  let image = "";
  if (listing?.photo && /^[a-f0-9]{64}$/.test(listing.photo_version || "") && !listing.restricted) {
    const media = new URL("/api/market-directory/storefront-media",website);
    media.searchParams.set("storefront",listing.name);
    media.searchParams.set("field",listing.photo);
    media.searchParams.set("version",listing.photo_version);
    image = media.href;
  }
  const meta = (property,value) => `<meta property="${property}" content="${escapeHTML(value)}">`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHTML(title)} | The Business Directory</title>
<meta name="description" content="${escapeHTML(details)}">
<meta name="apple-itunes-app" content="app-id=6773544566${listing ? ", app-argument=" + escapeHTML(canonical.href) : ""}">
${listing ? `<link rel="canonical" href="${escapeHTML(canonical.href)}">` : ""}
${meta("og:title",title)}${meta("og:description",details)}${meta("og:url",canonical.href)}${meta("og:type","website")}
${image ? meta("og:image",image) : ""}
<link rel="stylesheet" href="/styles.css">
</head>
<body><main class="section"><div class="wrap prose">
<p class="eyebrow">The Business Directory</p>
<h1>${escapeHTML(title)}</h1><p>${escapeHTML(details)}</p>
${image ? `<img src="${escapeHTML(image)}" alt="" width="320" loading="lazy">` : ""}
${listing ? `<p><a class="button" href="${appStore}">Get the iPhone app</a></p>
<p><strong>Already installed?</strong> Tap <strong>Open</strong> in Safari's app banner, or open
<a href="${escapeHTML(canonical.href)}">this storefront link</a> from Messages or Notes. No sign-in is needed to view it.</p>`
  : `<p><a class="button" href="${appStore}">View The Business Directory</a></p>`}
</div></main></body></html>`;
}

export default async function directoryShare(req, context) {
  const url = new URL(req.url);
  const id = context?.params?.id || /^\/business-directory\/share\/([^/]+)\/?$/.exec(url.pathname)?.[1] || url.searchParams.get("business_id") || "";
  const name = id ? "" : (url.searchParams.get("storefront") || url.searchParams.get("store") || url.searchParams.get("seller") || "").slice(0,300);
  if (!id && !name) return new Response(null,{status:302,headers:{Location:"/apps/the-business-directory.html"}});
  const listing = await sharedDirectoryBusiness(id,name);
  return new Response(storefrontPreview(req.url,listing), {
    status:listing ? 200 : 404,
    headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}
  });
}

export const config = {path:["/business-directory", "/business-directory/", "/business-directory/share/:id"],method:["GET","HEAD"]};
