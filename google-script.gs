// SpaceWalk helper. Runs in your own Google account (script.google.com): your Gmail sends the sign-up codes, and the script keeps
// the list of accounts. Its web address works like a password: put it only in GOOGLE_SCRIPT_URL, and never share it.
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var b = JSON.parse(e.postData.contents), store = PropertiesService.getScriptProperties();
    if (b.do === 'mail') {
      MailApp.sendEmail({ to: String(b.to), subject: String(b.subject), body: String(b.text), name: 'SpaceWalk' });
      return answer({ result: 'OK' });
    }
    if (b.do === 'get') {
      var n = Number(store.getProperty('parts')), text = '';
      for (var i = 0; i < n; i++) text += store.getProperty('part' + i);
      return answer({ result: n ? text : null });
    }
    if (b.do === 'set') { // a property holds 9 KB at most, so the text is stored in parts
      var parts = String(b.text).match(/[\s\S]{1,8000}/g) || [], all = { parts: String(parts.length) };
      parts.forEach(function (p, k) { all['part' + k] = p; });
      store.setProperties(all);
      return answer({ result: 'OK' });
    }
    return answer({ error: 'Unknown request' });
  } catch (err) {
    return answer({ error: String(err) });
  } finally { lock.releaseLock(); }
}
function answer(data) { return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON); }
// Run this once in the editor: Google asks for permission, and you get a test email.
function test() { MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'SpaceWalk is ready to send codes', 'It works.'); }
