export function printPayslipElement(containerEl, title = 'Phieu_luong') {
  if (!containerEl) {
    window.print();
    return;
  }

  const headNodes = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))
    .map((node) => node.outerHTML)
    .join('\n');

  const printWin = window.open('', '_blank', 'width=960,height=850');
  if (!printWin) {
    window.print();
    return;
  }

  printWin.document.write(`
    <!DOCTYPE html>
    <html lang="vi">
    <head>
      <meta charset="UTF-8" />
      <title>${title}</title>
      ${headNodes}
      <style>
        @page {
          size: A4 portrait;
          margin: 10mm 12mm;
        }
        html, body {
          background: #ffffff !important;
          margin: 0 !important;
          padding: 0 !important;
          width: 100% !important;
          height: auto !important;
          overflow: visible !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        .print-payslip-sheet {
          width: 100%;
          max-width: 100%;
          margin: 0 auto;
          padding: 0;
          background: #ffffff;
        }
        .print-payslip-sheet .ps {
          font-size: 11px !important;
          line-height: 1.32 !important;
        }
        .print-payslip-sheet .ps-sum {
          gap: 6px !important;
          margin: 8px 0 !important;
        }
        .print-payslip-sheet .ps-sum > div {
          padding: 6px 4px !important;
        }
        .print-payslip-sheet .ps-tbl td,
        .print-payslip-sheet .ps-tbl th {
          padding: 4px 6px !important;
          font-size: 10.5px !important;
        }
        .print-payslip-sheet .ps-sign {
          margin-top: 14px !important;
        }
        @media print {
          html, body {
            zoom: 0.94;
          }
        }
      </style>
    </head>
    <body>
      <div class="print-payslip-sheet">
        ${containerEl.innerHTML}
      </div>
      <script>
        window.onload = function() {
          setTimeout(function() {
            window.focus();
            window.print();
          }, 300);
        };
      </script>
    </body>
    </html>
  `);
  printWin.document.close();
}
