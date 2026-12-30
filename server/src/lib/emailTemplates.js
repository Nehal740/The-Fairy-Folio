'use strict';
/** Branded HTML + plain-text emails. Inline CSS only (email clients ignore <style>/external CSS). */
const config = require('../config');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BRAND = { purple: '#6b4a86', ink: '#3b2a4a', cream: '#fff8ec', blush: '#f7d6d0', gold: '#f2b84b' };
const base = () => String(config.publicBaseUrl || '').replace(/\/$/, '');
// Remote images only work when the site is on a public https address (not on localhost).
const canShowImages = () => /^https:\/\//.test(base());
const abs = (p) => (/^https?:\/\//.test(p || '') ? p : base() + (p && p.startsWith('/') ? p : '/' + (p || '')));

function layout({ preheader, title, bodyHtml, cta, footerHtml }) {
  const logo = canShowImages()
    ? `<img src="${esc(base())}/assets/img/logo-small.png" width="56" height="56" alt="The Fairy Folio" style="display:block;margin:0 auto 8px;border:0">`
    : '';
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:${BRAND.cream};font-family:Segoe UI,Arial,sans-serif;color:${BRAND.ink}">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader || '')}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.cream};padding:24px 12px"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #eadfcf">
<tr><td align="center" style="background:linear-gradient(135deg,${BRAND.blush},${BRAND.gold});background-color:${BRAND.blush};padding:26px 20px">${logo}
<div style="font-family:Georgia,serif;font-size:26px;font-weight:bold;color:${BRAND.ink}">The Fairy Folio</div>
<div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:${BRAND.purple};margin-top:4px">Where imagination meets creativity</div></td></tr>
<tr><td style="padding:30px 32px 10px;font-size:16px;line-height:1.6">${bodyHtml}</td></tr>
${cta ? `<tr><td align="center" style="padding:6px 32px 30px"><a href="${esc(cta.href)}" style="display:inline-block;background:${BRAND.purple};color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 28px;border-radius:999px">${esc(cta.label)}</a></td></tr>` : ''}
<tr><td style="padding:18px 32px 26px;background:#faf4e8;font-size:12px;line-height:1.6;color:#7a6a88;text-align:center">${footerHtml || ''}
<div>© The Fairy Folio · <a href="mailto:thefairyfolio@gmail.com" style="color:${BRAND.purple}">thefairyfolio@gmail.com</a></div></td></tr>
</table></td></tr></table></body></html>`;
}

function verificationEmail({ name, code, minutes }) {
  const first = String(name || '').split(' ')[0] || 'there';
  const text = `Hi ${first},\n\nYour The Fairy Folio verification code is: ${code}\n\nIt expires in ${minutes} minutes. If you did not create an account, you can ignore this email.\n\n— The Fairy Folio`;
  const html = layout({
    preheader: `Your verification code is ${code}`, title: 'Verify your email',
    bodyHtml: `<p style="margin:0 0 12px">Hi ${esc(first)},</p><p style="margin:0 0 18px">Enter this code on the website to verify your email and finish creating your account:</p>
      <div style="text-align:center;margin:8px 0 18px"><span style="display:inline-block;font-family:Consolas,monospace;font-size:36px;letter-spacing:10px;font-weight:bold;background:${BRAND.cream};border:2px dashed ${BRAND.purple};border-radius:12px;padding:14px 22px;color:${BRAND.ink}">${esc(code)}</span></div>
      <p style="margin:0 0 8px;font-size:14px;color:#7a6a88">This code expires in ${minutes} minutes. If you didn’t sign up, just ignore this email — no account will be created.</p>`,
    footerHtml: '<div style="margin-bottom:6px">Never share this code with anyone.</div>',
  });
  return { subject: `${code} is your The Fairy Folio verification code`, text, html };
}

function welcomeEmail({ name, unsubscribeUrl }) {
  const first = String(name || '').split(' ')[0] || 'there';
  const dash = `${base()}/#/dashboard`;
  const text = `Welcome to The Fairy Folio, ${first}!\n\nYour email is verified and your account is ready.\n\nWhat you can do now:\n- Explore our illustration portfolio: ${base()}/#/\n- Browse the Career & Internship programme: ${base()}/#/careers\n- Open your dashboard: ${dash}\n\nNeed anything? Write to thefairyfolio@gmail.com.\n\nWith warm wishes,\nThe Fairy Folio team\n\nUnsubscribe from updates: ${unsubscribeUrl}`;
  const html = layout({
    preheader: 'Your account is ready — welcome!', title: 'Welcome to The Fairy Folio',
    bodyHtml: `<h1 style="font-family:Georgia,serif;font-size:26px;margin:0 0 12px">Welcome, ${esc(first)}! ✨</h1>
      <p style="margin:0 0 14px">Your email is verified and your account is ready. We’re an illustration agency for storybooks, characters, book covers and more — and we’re so happy you’re here.</p>
      <p style="margin:0 0 6px"><b>Where to start</b></p>
      <ul style="margin:0 0 14px;padding-left:20px"><li>Explore our <a href="${esc(base())}/#/" style="color:${BRAND.purple}">illustration portfolio</a></li>
      <li>Browse the <a href="${esc(base())}/#/careers" style="color:${BRAND.purple}">Career &amp; Internship programme</a></li>
      <li>Open your <a href="${esc(dash)}" style="color:${BRAND.purple}">dashboard</a> to follow your courses</li></ul>
      <p style="margin:0">With warm wishes,<br>The Fairy Folio team</p>`,
    cta: { label: 'Go to my dashboard', href: dash },
    footerHtml: `<div style="margin-bottom:6px">You get updates about new books and work from us. <a href="${esc(unsubscribeUrl)}" style="color:${BRAND.purple}">Unsubscribe</a></div>`,
  });
  return { subject: 'Welcome to The Fairy Folio ✨', text, html };
}

function announcementEmail({ subject, headline, body, linkPath, imageUrl, items, unsubscribeUrl }) {
  const href = linkPath ? abs(linkPath) : base() + '/#/';
  const paras = String(body || '').split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  const img = imageUrl && canShowImages()
    ? `<img src="${esc(abs(imageUrl))}" alt="" width="536" style="display:block;width:100%;max-width:536px;height:auto;border-radius:12px;margin:0 0 18px;border:0">` : '';
  const list = (items && items.length) ? `<ul style="margin:0 0 14px;padding-left:20px">${items.map((i) => `<li><a href="${esc(abs(i.path))}" style="color:${BRAND.purple}">${esc(i.title)}</a></li>`).join('')}</ul>` : '';
  const text = `${headline}\n\n${body}\n\n${(items || []).map((i) => `- ${i.title}: ${abs(i.path)}`).join('\n')}${items && items.length ? '\n\n' : ''}See it here: ${href}\n\n— The Fairy Folio (thefairyfolio@gmail.com)\n\nUnsubscribe from updates: ${unsubscribeUrl}`;
  const html = layout({
    preheader: headline, title: subject,
    bodyHtml: `${img}<h1 style="font-family:Georgia,serif;font-size:26px;margin:0 0 12px;color:${BRAND.ink}">${esc(headline)}</h1>${paras}${list}`,
    cta: { label: 'See what’s new', href },
    footerHtml: `<div style="margin-bottom:6px">You’re receiving this because you have an account at The Fairy Folio. <a href="${esc(unsubscribeUrl)}" style="color:${BRAND.purple}">Unsubscribe</a></div>`,
  });
  return { subject, text, html };
}

module.exports = { verificationEmail, welcomeEmail, announcementEmail, esc };
