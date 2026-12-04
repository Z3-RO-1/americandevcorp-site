from pathlib import Path
import zipfile,hashlib,json
root=Path('/private/tmp/directory-signin-diagnosis')
out=Path.cwd()/'verification/admin-email-faceid-20261129'
s=(root/'guarded-published-market-directory.mjs').read_text()
a=s.index('// netlify/functions/_shared/directory-admin-security.mjs\n')
b=s.index('// netlify/functions/_shared/email.mjs\n',a)
s=s[:a]+'import { createDirectoryAdminSecurity, directoryAdminEmail } from "./_shared/directory-admin-security.mjs";\n\n'+s[b:]
old='setupKey: () => Netlify.env.get("MARKET_DIRECTORY_ADMIN_PASSKEY_SETUP")'
assert s.count(old)==1
s=s.replace(old,old+',\n  send: sendEmail, codeSecret: () => Netlify.env.get("ADMIN_SESSION_SECRET") || Netlify.env.get("ADMIN_PASSWORD")')
entry='netlify/functions/market-directory.mjs'
added=['netlify/functions/_shared/directory-admin-security.mjs','netlify/functions/_shared/json.mjs']
dest=out/'market-directory-admin-email-passkey.zip'
with zipfile.ZipFile(root/'market-directory-config-guard.zip') as before,zipfile.ZipFile(dest,'w') as after:
 for info in before.infolist():after.writestr(info,s.encode() if info.filename==entry else before.read(info.filename))
 for name in added:
  assert name not in before.namelist()
  after.write(name,name,compress_type=zipfile.ZIP_DEFLATED)
with zipfile.ZipFile(root/'market-directory-config-guard.zip') as before,zipfile.ZipFile(dest) as after:
 assert [i for i in before.namelist() if before.read(i)!=after.read(i)]==[entry]
 after.extractall(out/'bundle')
receipt={'status':'PREPARED_NOT_DEPLOYED','path':str(dest),'sha256':hashlib.sha256(dest.read_bytes()).hexdigest(),'changedEntries':[entry],'addedEntries':added,'otherZipEntriesUnchanged':True,'realOwnerSignIn':'PENDING'}
(out/'artifact.json').write_text(json.dumps(receipt,indent=2))
print(json.dumps(receipt))
