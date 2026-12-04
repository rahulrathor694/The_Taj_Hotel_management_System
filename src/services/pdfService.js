
const NAVY = "#0b1f3a";
const GOLD = "#c9a14a";

function renderPdfBuffer(buildFn, options = {}) {
  const PDFDocument = require("pdfkit");
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 36, ...options });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    buildFn(doc);
    doc.end();
  });
}

function drawTable(doc, headers, rows, colWidths) {
  const startX = doc.page.margins.left;
  const pageBottom = doc.page.height - doc.page.margins.bottom;
  const totalWidth = colWidths.reduce((a, b) => a + b, 0);
  let y = doc.y;

  const drawRow = (cells, isHeader = false) => {
    const padding = 5;
    doc.font(isHeader ? "Helvetica-Bold" : "Helvetica").fontSize(8.5);
    let maxH = 18;
    cells.forEach((cell, idx) => {
      const text = String(cell ?? "");
      const h = doc.heightOfString(text, { width: Math.max(20, colWidths[idx] - padding * 2) }) + padding * 2;
      if (h > maxH) maxH = h;
    });

    if (y + maxH > pageBottom) {
      doc.addPage();
      y = doc.page.margins.top;
      if (!isHeader) {
        drawRow(headers, true);
      }
    }

    let x = startX;
    if (isHeader) {
      doc.rect(startX, y, totalWidth, maxH).fill(NAVY);
    }
    cells.forEach((cell, idx) => {
      const w = colWidths[idx];
      doc.lineWidth(0.5).strokeColor(GOLD).rect(x, y, w, maxH).stroke();
      doc
        .fillColor(isHeader ? "#ffffff" : "#111111")
        .font(isHeader ? "Helvetica-Bold" : "Helvetica")
        .fontSize(8.5)
        .text(String(cell ?? ""), x + padding, y + padding, {
          width: Math.max(20, w - padding * 2),
        });
      x += w;
    });
    y += maxH;
    doc.y = y;
  };

  drawRow(headers, true);
  rows.forEach((row) => drawRow(row, false));
}

async function invoicePdf(data, number, isFinal = true) {
  return renderPdfBuffer((doc) => {
    doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(20).text(String(data.hotel || "THE TAJ"));
    doc.fillColor("#333333").font("Helvetica").fontSize(10).text(String(data.address || ""));
    doc.text(`GSTIN: ${data.gstin || "Not applicable (academic demonstration)"}`);
    doc.moveDown(0.8);

    doc
      .fillColor(NAVY)
      .font("Helvetica-Bold")
      .fontSize(13)
      .text(`${isFinal ? "TAX INVOICE " : "PROFORMA (not a final invoice) "}${number}`);
    doc.fillColor("#222222").font("Helvetica").fontSize(10);
    doc.text(`Guest: ${data.customer} (${data.email})`);
    doc.text(`Booking ${data.reference} | Stay ${data.check_in} to ${data.check_out} | Dated ${data.date}`);
    doc.moveDown(0.8);

    const rows = (data.lines || []).map((x) => [x.label, x.amount]);
    const summaryRows = [
      ["Subtotal", data.subtotal],
      ["Discount", data.discount],
      ["CGST", data.cgst],
      ["SGST", data.sgst],
      ["Total payable", data.payable],
      ["Paid", data.paid],
      ["Refunded", data.refunded],
      ["Balance due", data.balance],
    ];
    drawTable(doc, ["Description", "Amount (Rs.)"], [...rows, ...summaryRows], [390, 130]);

    doc.moveDown(1);
    doc
      .fontSize(9)
      .fillColor("#555555")
      .text("Fictional hotel – final-year project document. Not a commercial tax document.");
  });
}

async function reportPdf(title, columns, rows) {
  return renderPdfBuffer(
    (doc) => {
      doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(18).text(`THE TAJ – ${title}`);
      doc.moveDown(0.6);
      if (!rows || rows.length === 0) {
        doc.fillColor("#333333").font("Helvetica").fontSize(10).text("No records for this period.");
        return;
      }
      const usableWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const colWidth = usableWidth / Math.max(1, columns.length);
      const widths = columns.map(() => colWidth);
      drawTable(doc, columns, rows, widths);
    },
    { layout: "landscape" }
  );
}

module.exports = { invoicePdf, reportPdf };
