'use strict';
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const config = require('../config');
const db = require('../db');

async function renderCertificatePdf(cert) {
  const { rows } = await db.query('SELECT config FROM certificate_templates WHERE id=$1', [cert.template_id]);
  const { rows: act } = rows[0] ? { rows: [] } : await db.query('SELECT config FROM certificate_templates WHERE is_active LIMIT 1');
  const t = (rows[0] || act[0] || { config: {} }).config;
  const primary = t.primaryColor || '#6B5083', accent = t.accentColor || '#D5799E', bg = t.backgroundColor || '#FFFBF1';
  const url = `${config.publicBaseUrl}/#/verify/${cert.public_id}`;
  const qr = await QRCode.toBuffer(url, { margin: 1, width: 240 });
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, info: { Title: `Certificate ${cert.public_id}`, Author: 'The Fairy Folio' } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((res) => doc.on('end', () => res(Buffer.concat(chunks))));
  const W = doc.page.width, H = doc.page.height;
  const fontPath = config.certificateFontPath;
  if (fontPath && fs.existsSync(fontPath)) { doc.registerFont('Custom', fontPath); }
  const F = (bold) => (fontPath && fs.existsSync(fontPath) ? 'Custom' : bold ? 'Helvetica-Bold' : 'Helvetica');
  doc.rect(0, 0, W, H).fill(bg);
  doc.lineWidth(4).strokeColor(primary).rect(24, 24, W - 48, H - 48).stroke();
  doc.lineWidth(1).strokeColor(accent).rect(34, 34, W - 68, H - 68).stroke();
  const logo = path.join(config.staticRoot, 'assets', 'img', 'logo.png');
  if (t.showLogo !== false && fs.existsSync(logo)) { try { doc.image(logo, W / 2 - 35, 52, { fit: [70, 70], align: 'center' }); } catch (_) { /* ignore bad logo */ } }
  doc.fillColor(primary).font(F(true)).fontSize(34).text(t.heading || 'Certificate of Completion', 0, 135, { align: 'center', width: W });
  doc.fillColor('#444').font(F(false)).fontSize(14).text(t.preText || 'This is to certify that', 0, 190, { align: 'center', width: W });
  let size = 36; const name = cert.student_name;
  doc.font(F(true));
  while (size > 16 && doc.fontSize(size).widthOfString(name) > W - 160) size -= 2;
  doc.fillColor(accent).fontSize(size).text(name, 0, 215, { align: 'center', width: W });
  doc.fillColor('#444').font(F(false)).fontSize(14).text(t.postText || 'has successfully completed the course', 0, 270, { align: 'center', width: W });
  let cs = 24; doc.font(F(true));
  while (cs > 14 && doc.fontSize(cs).widthOfString(cert.course_title) > W - 160) cs -= 2;
  doc.fillColor(primary).fontSize(cs).text(cert.course_title, 80, 296, { align: 'center', width: W - 160 });
  const d = new Date(cert.completed_at).toISOString().slice(0, 10);
  doc.fillColor('#444').font(F(false)).fontSize(12).text(`Completed on ${d}`, 0, 345, { align: 'center', width: W });
  doc.moveTo(90, 440).lineTo(260, 440).strokeColor('#888').lineWidth(1).stroke();
  doc.fontSize(11).fillColor('#444').text(t.signatoryName || '', 90, 424, { width: 170, align: 'center' });
  doc.fontSize(10).fillColor('#777').text(t.signatoryTitle || 'Authorized Signatory', 90, 446, { width: 170, align: 'center' });
  doc.image(qr, W - 170, H - 170, { width: 90 });
  doc.fontSize(8).fillColor('#555').text('Scan to verify', W - 170, H - 76, { width: 90, align: 'center' });
  doc.fontSize(10).fillColor('#444').text(`Certificate ID: ${cert.public_id}`, 0, H - 95, { align: 'center', width: W });
  doc.fontSize(9).fillColor('#777').text(`Verify at ${url}`, 0, H - 80, { align: 'center', width: W });
  doc.fontSize(9).text(t.footerText || 'Issued by The Fairy Folio', 0, H - 62, { align: 'center', width: W });
  doc.end();
  return done;
}
module.exports = { renderCertificatePdf };
