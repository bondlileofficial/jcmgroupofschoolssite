(function (root) {
  const categories = ['Tuition', 'French', 'Swimming'];

  function amount(value, label, exact = false) {
    if (value === '' || value === null || value === undefined || !Number.isFinite(Number(value))) throw new Error(`${label} must be a valid amount.`);
    const number = Number(value);
    if (Math.abs(number) > 100000000) throw new Error(`${label} is too large.`);
    if (exact && Math.abs(number * 100 - Math.round(number * 100)) > 0.000001) throw new Error(`${label} must have at most two decimal places.`);
    return Math.round(number * 100);
  }

  function prepare(students, db, feeBalance, sync, options) {
    if (!Array.isArray(students) || !students.length) throw new Error('No active primary learners match the selected filters.');
    if (!/^\d{4}$/.test(String(options.year)) || Number(options.year) < 1900 || ![1, 2, 3].includes(Number(options.term))) throw new Error('Select a valid term and year.');
    const date = new Date(options.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(options.date) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== options.date) throw new Error('Select a valid invoice date.');
    if (!['balances', 'new-term'].includes(options.mode)) throw new Error('Select an invoice type.');
    const charges = categories.map((name) => {
      if (options.mode === 'balances') return 0;
      const cents = amount(options.charges[name], `New-term ${name.toLowerCase()} charge`, true);
      if (cents < 0) throw new Error('New-term charges cannot be negative.');
      return cents;
    });
    return students.map((student) => {
      if (!student.id || !student.name || student.status !== 'Active' || (student.campus || student.school) !== 'primary') throw new Error('Only active primary learners can receive this invoice.');
      const details = options.details[student.id] || {};
      const activities = ['French', 'Swimming'].map((type) => sync.activityBalance(db, student.id, type, options.balanceYear));
      const balances = [
        { cents: amount(feeBalance(student), `Tuition balance for ${student.name}`), known: true },
        ...activities.map((entry, index) => ({ cents: amount(entry.amount, `${categories[index + 1]} balance for ${student.name}`), known: entry.known }))
      ];
      const periods = categories.map((category, index) => {
        const period = String(details.periods?.[category] || '').trim();
        if (balances[index].cents && !period) throw new Error(`Enter the term and year for ${student.name}'s ${category.toLowerCase()} balance.`);
        return period;
      });
      return {
        name: student.name, guardian: student.guardian || '', grade: student.grade || '',
        studentId: student.id, admissionNumber: student.admissionNumber || student.id,
        date: options.date, year: Number(options.year), term: Number(options.term),
        balanceYear: options.balanceYear, mode: options.mode, charges, balances, periods,
        total: balances.reduce((sum, entry) => sum + entry.cents, 0) + charges.reduce((sum, entry) => sum + entry, 0)
      };
    });
  }

  function reference(number) {
    if (!Number.isSafeInteger(number) || number < 1) throw new Error('Invalid invoice number returned by the database.');
    return `jcm-2027/${String(number).padStart(3, '0')}`;
  }

  async function renderWord(JSZip, invoice, template, xmlTools) {
    if (!JSZip) throw new Error('The Word document library could not be loaded.');
    if (!template) throw new Error('The Word invoice template has not loaded.');
    if (!invoice.reference) throw new Error('An invoice number is required.');
    const zip = await JSZip.loadAsync(template);
    const documentFile = zip.file('word/document.xml');
    if (!documentFile) throw new Error('The Word invoice template is invalid.');
    const parser = xmlTools || root;
    const doc = new parser.DOMParser().parseFromString(await documentFile.async('string'), 'application/xml');
    const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const all = (node, name) => Array.from(node.getElementsByTagNameNS(ns, name));
    const children = (node, name) => Array.from(node.childNodes).filter((child) => child.namespaceURI === ns && child.localName === name);
    const textOf = (node) => all(node, 't').map((text) => text.textContent).join('');
    const textNodes = all(doc, 't');
    const findText = (value) => {
      const matches = textNodes.filter((node) => node.textContent === value);
      if (matches.length !== 1) throw new Error(`The Word template field ${value} is missing or ambiguous.`);
      return matches[0];
    };
    const after = (label, value, count = 1) => {
      const index = textNodes.indexOf(findText(label));
      for (let i = 1; i <= count; i++) {
        const node = textNodes[index + i];
        if (!node || !/^[\u2026.]+$/.test(node.textContent)) throw new Error(`The Word template field ${label} is invalid.`);
        node.textContent = i === 1 ? value : '';
      }
    };
    after('INVOICE TO: ', (invoice.guardian || 'NOT RECORDED').toUpperCase(), 2);
    after(': ', invoice.name.toUpperCase());
    after('DATE: ', invoice.date);
    const number = textNodes.filter((node) => /^INVOICE NO: [\u2026.]+$/.test(node.textContent));
    if (number.length !== 1) throw new Error('The Word template invoice number field is invalid.');
    number[0].textContent = `INVOICE NO: ${invoice.reference.toUpperCase()}`;

    const tables = all(doc, 'tbl').filter((table) => all(table, 't').some((node) => node.textContent === 'Outstanding Bal'));
    if (tables.length !== 1) throw new Error('The Word invoice table is missing or ambiguous.');
    const table = tables[0];
    const body = all(doc, 'body')[0];
    const payment = children(body, 'p').find((paragraph) => textOf(paragraph).startsWith('Payment Details:'));
    const tableProperties = children(table, 'tblPr')[0];
    const positioning = children(tableProperties, 'tblpPr')[0];
    if (!payment || !positioning) throw new Error('The Word invoice layout is invalid.');
    tableProperties.removeChild(positioning);
    body.insertBefore(table, payment);
    const rows = children(table, 'tr');
    const row = (label) => {
      const matches = rows.filter((entry) => textOf(children(entry, 'tc')[0]).trim() === label);
      if (matches.length !== 1) throw new Error(`The Word template row ${label} is missing or ambiguous.`);
      return matches[0];
    };
    const setCell = (entry, column, values) => {
      const cell = children(entry, 'tc')[column];
      const paragraph = children(cell, 'p')[0];
      if (!cell || !paragraph) throw new Error('The Word template table cell is invalid.');
      Array.from(paragraph.childNodes).filter((node) => node.namespaceURI === ns && node.localName !== 'pPr').forEach((node) => paragraph.removeChild(node));
      values.forEach((value, index) => {
        const run = doc.createElementNS(ns, 'w:r');
        if (index) run.appendChild(doc.createElementNS(ns, 'w:br'));
        const text = doc.createElementNS(ns, 'w:t');
        text.setAttribute('xml:space', 'preserve');
        text.textContent = String(value).toUpperCase();
        run.appendChild(text);
        paragraph.appendChild(run);
      });
    };
    const fmt = (cents) => (cents < 0 ? '-$' : '$') + (Math.abs(cents) / 100).toFixed(2);
    table.removeChild(row('Registration Fee'));
    categories.forEach((name, index) => {
      const entry = row(name);
      setCell(entry, 1, [invoice.mode === 'new-term' ? `T${invoice.term} ${invoice.year}` : 'N/A']);
      setCell(entry, 2, [invoice.mode === 'new-term' ? fmt(invoice.charges[index]) : 'N/A']);
    });
    setCell(row('Other'), 1, ['N/A']);
    setCell(row('Other'), 2, ['N/A']);
    const outstandingRow = row('Outstanding Bal');
    const height = children(children(outstandingRow, 'trPr')[0], 'trHeight')[0];
    if (height) height.parentNode.removeChild(height);
    const descriptions = categories.map((name, index) => invoice.balances[index].cents
      ? `${name === 'Tuition' ? 'Fees' : name}: ${invoice.periods[index]}` : '').filter(Boolean);
    setCell(outstandingRow, 1, descriptions.length ? descriptions : ['N/A']);
    setCell(outstandingRow, 2, [descriptions.length ? fmt(invoice.balances.reduce((sum, entry) => sum + entry.cents, 0)) : 'N/A']);
    setCell(row('Total'), 2, [fmt(invoice.total)]);
    const blankRows = rows.filter((entry) => children(entry, 'tc').every((cell) => !textOf(cell).trim()));
    blankRows.forEach((entry) => table.removeChild(entry));
    const missing = categories.filter((name, index) => !invoice.balances[index].known);
    const notes = [];
    if (missing.length) notes.push(`${missing.join(' AND ')} BALANCE NOT RECORDED; TREATED AS ZERO.`);
    if (invoice.balances.some((entry) => entry.cents < 0)) notes.push('NEGATIVE BALANCES ARE CREDITS.');
    if (notes.length) {
      const note = doc.createElementNS(ns, 'w:p');
      const run = doc.createElementNS(ns, 'w:r');
      const text = doc.createElementNS(ns, 'w:t');
      text.textContent = notes.join(' ');
      run.appendChild(text);
      note.appendChild(run);
      body.insertBefore(note, payment);
    }
    zip.file('word/document.xml', new parser.XMLSerializer().serializeToString(doc));
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }

  function filename(invoice) {
    return `invoice-${String(invoice.admissionNumber).replace(/[^a-z0-9_-]/gi, '_')}-${invoice.reference.replace(/[^a-z0-9_-]/gi, '_')}.pdf`;
  }

  async function render(jsPDF, JSZip, invoice, template, xmlTools) {
    if (!jsPDF) throw new Error('The PDF library could not be loaded.');
    const word = await renderWord(JSZip, invoice, template, xmlTools);
    const zip = await JSZip.loadAsync(word);
    const parser = xmlTools || root;
    const doc = new parser.DOMParser().parseFromString(await zip.file('word/document.xml').async('string'), 'application/xml');
    const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const all = (node, name) => Array.from(node.getElementsByTagNameNS(ns, name));
    const children = (node, name) => Array.from(node.childNodes).filter((child) => child.namespaceURI === ns && child.localName === name);
    const textOf = (node) => all(node, 't').map((text) => text.textContent).join('');
    const tables = all(doc, 'tbl');
    const table = tables.find((entry) => textOf(entry).includes('Outstanding Bal'));
    const header = tables.find((entry) => textOf(entry).includes('INVOICE') && entry !== table);
    const image = zip.file('word/media/image1.jpg');
    if (!table || !header || !image) throw new Error('The Word invoice template is missing its table, header or logo.');
    const headerText = all(header, 't').map((entry) => entry.textContent.trim()).filter(Boolean);
    if (headerText.length < 3) throw new Error('The Word invoice contact details are missing.');
    const schoolName = all(doc, 't').find((entry) => entry.textContent.trim() === 'JCM PRIMARY SCHOOL');
    if (!schoolName) throw new Error('The Word invoice school name is missing.');
    const body = all(doc, 'body')[0];
    const paragraphs = children(body, 'p');
    const paymentIndex = paragraphs.findIndex((entry) => textOf(entry).startsWith('Payment Details:'));
    if (paymentIndex < 0 || !paragraphs[paymentIndex + 3]) throw new Error('The Word invoice payment details are missing.');
    const paymentText = paragraphs.slice(paymentIndex, paymentIndex + 4).map(textOf);
    const message = paragraphs.find((entry) => textOf(entry).startsWith('Should you have any questions'));
    if (!message) throw new Error('The Word invoice closing message is missing.');

    const pdf = new jsPDF({ format: 'a4', unit: 'pt' });
    const width = pdf.internal.pageSize.getWidth(), height = pdf.internal.pageSize.getHeight();
    const left = 72, right = width - 72, contentWidth = right - left;
    const fontSize = 11, lineHeight = 15, pageBottom = height - 60;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(fontSize);
    const logo = `data:image/jpeg;base64,${await image.async('base64')}`;
    const props = pdf.getImageProperties(logo);
    const logoHeight = 72, logoWidth = logoHeight * props.width / props.height;
    pdf.addImage(logo, 'JPEG', (width - logoWidth) / 2, 36, logoWidth, logoHeight);
    pdf.setLineWidth(1);
    pdf.line(left, 78, (width - logoWidth) / 2 - 15, 78);
    pdf.line((width + logoWidth) / 2 + 15, 78, right, 78);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(20);
    pdf.text(schoolName.textContent.toUpperCase(), width / 2, 128, { align: 'center' });
    pdf.setFontSize(22);
    pdf.text(headerText[0].toUpperCase(), left + 55, 190);
    pdf.line(width / 2, 163, width / 2, 205);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(fontSize);
    pdf.text(headerText[1].toUpperCase(), width / 2 + 12, 179);
    pdf.text(headerText[2].toUpperCase(), width / 2 + 12, 196);
    pdf.setLineWidth(2);
    pdf.line(left, 207, right, 207);
    pdf.setLineWidth(0.5);
    const split = (value, maxWidth) => pdf.splitTextToSize(String(value).toUpperCase(), maxWidth);
    let y = 235;
    const headerRow = (a, b) => {
      const gap = 18, colWidth = (contentWidth - gap) / 2;
      const first = split(a, colWidth), second = split(b, colWidth);
      pdf.text(first, left, y, { lineHeightFactor: lineHeight / fontSize });
      pdf.text(second, left + colWidth + gap, y, { lineHeightFactor: lineHeight / fontSize });
      y += Math.max(first.length, second.length) * lineHeight + 10;
    };
    headerRow(`INVOICE TO: ${invoice.guardian || 'NOT RECORDED'}`, `INVOICE NO: ${invoice.reference}`);
    headerRow(`LEARNER: ${invoice.name}`, `DATE: ${invoice.date}`);
    y += 8;
    const widths = [140, contentWidth - 230, 90], xs = [left, left + widths[0], left + widths[0] + widths[1]];
    const nextPage = () => { pdf.addPage(); y = 60; };
    const rows = children(table, 'tr');
    rows.forEach((entry, rowIndex) => {
      const cells = children(entry, 'tc');
      if (cells.length !== 3) throw new Error('The Word invoice table has an invalid row.');
      pdf.setFont('helvetica', rowIndex === 0 ? 'bold' : 'normal');
      const lines = cells.map((cell, index) => {
        const parts = index === 1 && textOf(cells[0]).trim() === 'Outstanding Bal'
          ? all(cell, 't').map((node) => node.textContent) : [textOf(cell)];
        return parts.flatMap((part) => split(part, widths[index] - 10));
      });
      let offset = 0, count = Math.max(...lines.map((part) => part.length), 1);
      while (offset < count) {
        if (pageBottom - y < lineHeight + 8) nextPage();
        const capacity = Math.max(1, Math.floor((pageBottom - y - 8) / lineHeight));
        const visible = Math.min(capacity, count - offset);
        const rowHeight = visible * lineHeight + 8;
        cells.forEach((cell, index) => {
          pdf.rect(xs[index], y, widths[index], rowHeight);
          const part = lines[index].slice(offset, offset + visible);
          if (part.length) pdf.text(part, xs[index] + 5, y + 14, { lineHeightFactor: lineHeight / fontSize });
        });
        y += rowHeight;
        offset += visible;
        if (offset < count) nextPage();
      }
    });
    pdf.setFont('helvetica', 'normal');
    const notes = paragraphs.slice(0, paymentIndex).map(textOf).filter((text) => text.includes('BALANCE NOT RECORDED') || text.includes('NEGATIVE BALANCES ARE CREDITS'));
    const footer = [...notes, 'PAYMENT DETAILS:', paymentText[0].replace(/^Payment Details:/, ''), ...paymentText.slice(1), textOf(message).replace(/Thank You$/, ''), 'THANK YOU', '____________________', 'PRINCIPAL'];
    y += 18;
    footer.forEach((part) => {
      const lines = split(part, contentWidth);
      lines.forEach((line) => {
        if (y + lineHeight > pageBottom) nextPage();
        pdf.text(line, left, y);
        y += lineHeight;
      });
      if (part === 'PAYMENT DETAILS:' || part === paymentText[3] || part === 'THANK YOU') y += 8;
    });
    return pdf;
  }

  const api = { prepare, reference, renderWord, render, filename };
  if (typeof module !== 'undefined') module.exports = api;
  else root.JCMInvoice = api;
})(typeof window !== 'undefined' ? window : globalThis);
