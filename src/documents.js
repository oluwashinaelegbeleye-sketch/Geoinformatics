const PDFDocument = require('pdfkit');
const {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  AlignmentType,
} = require('docx');

/* ---------- Markdown-subset parser ---------- */
function parseMarkdown(md) {
  const blocks = [];
  for (const raw of md.replace(/\r/g, '').split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (/^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.includes('-')) continue; // table separator rows

    let m;
    if ((m = line.match(/^#{1}\s+(.*)/))) blocks.push({ type: 'h1', text: m[1] });
    else if ((m = line.match(/^#{2}\s+(.*)/))) blocks.push({ type: 'h2', text: m[1] });
    else if ((m = line.match(/^#{3,6}\s+(.*)/))) blocks.push({ type: 'h3', text: m[1] });
    else if ((m = line.match(/^\s*[-*+]\s+(.*)/))) blocks.push({ type: 'bullet', text: m[1] });
    else if ((m = line.match(/^\s*(\d+)[.)]\s+(.*)/))) blocks.push({ type: 'number', n: m[1], text: m[2] });
    else if (line.startsWith('|')) blocks.push({ type: 'para', text: line.replace(/\|/g, ' | ').replace(/\s+/g, ' ').trim() });
    else blocks.push({ type: 'para', text: line.trim() });
  }
  return blocks;
}

const stripInline = (t) => t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/(^|\s)\*(.+?)\*/g, '$1$2').replace(/`/g, '');

function sanitizePdf(t) {
  const map = {
    '\u0394': 'Delta', '\u03b4': 'delta', '\u03c6': 'phi', '\u03a6': 'Phi', '\u03bb': 'lambda',
    '\u03b8': 'theta', '\u03b1': 'alpha', '\u03b2': 'beta', '\u03c3': 'sigma', '\u03a3': 'Sum',
    '\u03c0': 'pi', '\u2264': '<=', '\u2265': '>=', '\u2248': '~', '\u2192': '->', '\u2212': '-',
    '\u2013': '-', '\u2014': '-', '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"',
    '\u2022': '-', '\u2032': "'", '\u2033': '"', '\u221a': 'sqrt', '\u2211': 'Sum',
  };
  return t.replace(/[^\x00-\xFF]/g, (c) => map[c] ?? '?');
}

function safeFileName(title) {
  return (
    title
      .replace(/[^a-zA-Z0-9 _-]/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 60) || 'Assignment'
  );
}

function extractTitle(md, fallback) {
  const m = md.match(/^\s*#\s+(.+)$/m);
  return (m ? stripInline(m[1]) : fallback).trim();
}

/* ---------- PDF ---------- */
function buildPdf(md, fallbackTitle, botName) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 64, bottom: 64, left: 64, right: 64 } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const title = extractTitle(md, fallbackTitle);
    const date = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });

    doc.font('Helvetica-Bold').fontSize(20).fillColor('#0b3d5c').text(sanitizePdf(title), { align: 'center' });
    doc.moveDown(0.4);
    doc.font('Helvetica').fontSize(10).fillColor('#555555')
      .text(sanitizePdf(`Prepared with ${botName}  |  ${date}`), { align: 'center' });
    doc.moveDown(0.6);
    const y = doc.y;
    doc.moveTo(64, y).lineTo(doc.page.width - 64, y).strokeColor('#0b3d5c').lineWidth(1).stroke();
    doc.moveDown(1);

    let skippedTitle = false;
    for (const b of parseMarkdown(md)) {
      const text = sanitizePdf(stripInline(b.text));
      switch (b.type) {
        case 'h1':
          if (!skippedTitle) { skippedTitle = true; break; }
          doc.moveDown(0.6).font('Helvetica-Bold').fontSize(16).fillColor('#0b3d5c').text(text);
          doc.moveDown(0.3);
          break;
        case 'h2':
          doc.moveDown(0.8).font('Helvetica-Bold').fontSize(14).fillColor('#0b3d5c').text(text);
          doc.moveDown(0.3);
          break;
        case 'h3':
          doc.moveDown(0.5).font('Helvetica-Bold').fontSize(12).fillColor('#222222').text(text);
          doc.moveDown(0.2);
          break;
        case 'bullet':
          doc.font('Helvetica').fontSize(11).fillColor('#111111')
            .text(`-  ${text}`, { indent: 12, align: 'left', paragraphGap: 3 });
          break;
        case 'number':
          doc.font('Helvetica').fontSize(11).fillColor('#111111')
            .text(`${b.n}.  ${text}`, { indent: 12, align: 'left', paragraphGap: 3 });
          break;
        default:
          doc.font('Helvetica').fontSize(11).fillColor('#111111')
            .text(text, { align: 'justify', paragraphGap: 6, lineGap: 2 });
      }
    }
    doc.end();
  });
}

/* ---------- DOCX ---------- */
function runsFrom(text) {
  const runs = [];
  const parts = text.replace(/`/g, '').split(/(\*\*.+?\*\*)/g);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**')) runs.push(new TextRun({ text: part.slice(2, -2), bold: true }));
    else runs.push(new TextRun({ text: part.replace(/(^|\s)\*(.+?)\*/g, '$1$2') }));
  }
  return runs;
}

async function buildDocx(md, fallbackTitle, botName) {
  const title = extractTitle(md, fallbackTitle);
  const date = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });

  const children = [
    new Paragraph({ text: title, heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 300 },
      children: [new TextRun({ text: `Prepared with ${botName}  |  ${date}`, italics: true, color: '555555', size: 20 })],
    }),
  ];

  let skippedTitle = false;
  for (const b of parseMarkdown(md)) {
    switch (b.type) {
      case 'h1':
        if (!skippedTitle) { skippedTitle = true; break; }
        children.push(new Paragraph({ text: stripInline(b.text), heading: HeadingLevel.HEADING_1 }));
        break;
      case 'h2':
        children.push(new Paragraph({ text: stripInline(b.text), heading: HeadingLevel.HEADING_2 }));
        break;
      case 'h3':
        children.push(new Paragraph({ text: stripInline(b.text), heading: HeadingLevel.HEADING_3 }));
        break;
      case 'bullet':
        children.push(new Paragraph({ children: runsFrom(b.text), bullet: { level: 0 }, spacing: { after: 80 } }));
        break;
      case 'number':
        children.push(new Paragraph({ children: runsFrom(`${b.n}. ${b.text}`), indent: { left: 360 }, spacing: { after: 80 } }));
        break;
      default:
        children.push(new Paragraph({ children: runsFrom(b.text), alignment: AlignmentType.JUSTIFIED, spacing: { after: 140 } }));
    }
  }

  const doc = new Document({
    creator: botName,
    title,
    styles: { default: { document: { run: { font: 'Calibri', size: 24 } } } },
    sections: [{ children }],
  });
  return Packer.toBuffer(doc);
}

module.exports = { buildPdf, buildDocx, extractTitle, safeFileName };
