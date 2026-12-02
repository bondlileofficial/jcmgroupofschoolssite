(function (root) {
  const categories = ['Tuition', 'French', 'Swimming'];

  function amount(value, label, exact = false) {
    if (value === '' || value === null || value === undefined || !Number.isFinite(Number(value))) {
      throw new Error(`${label} must be a valid amount.`);
    }
    const number = Number(value);
    if (Math.abs(number) > 100000000) throw new Error(`${label} is too large.`);
    if (exact && Math.abs(number * 100 - Math.round(number * 100)) > 0.000001) throw new Error(`${label} must have at most two decimal places.`);
    return Math.round(number * 100);
  }

  function prepare(students, db, feeBalance, sync, options, createReference) {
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
    const references = new Set();
    return students.map((student) => {
      if (!student.id || !student.name || student.status !== 'Active' || (student.campus || student.school) !== 'primary') throw new Error('Only active primary learners can receive this invoice.');
      const activities = ['French', 'Swimming'].map((type) => sync.activityBalance(db, student.id, type, options.balanceYear));
      const balances = [
        { cents: amount(feeBalance(student), `Tuition balance for ${student.name}`), known: true },
        ...activities.map((entry, index) => ({ cents: amount(entry.amount, `${categories[index + 1]} balance for ${student.name}`), known: entry.known }))
      ];
      const reference = createReference();
      if (typeof reference !== 'string' || !reference || references.has(reference)) throw new Error('Could not generate a unique invoice reference.');
      references.add(reference);
      return {
        reference, name: student.name, guardian: student.guardian || '', grade: student.grade || '',
        studentId: student.id, admissionNumber: student.admissionNumber || student.id,
        date: options.date, year: Number(options.year), term: Number(options.term),
        balanceYear: options.balanceYear, mode: options.mode, charges, balances,
        total: balances.reduce((sum, entry) => sum + entry.cents, 0) + charges.reduce((sum, entry) => sum + entry, 0)
      };
    });
  }

  function render(jsPDF, invoice, template) {
    if (!jsPDF) throw new Error('The PDF library could not be loaded.');
    if (!template) throw new Error('The invoice template has not loaded.');
    const pdf = new jsPDF({ format: 'a4' });
    pdf.addImage(template, 'JPEG', 0, 0, 210, 297);
    const fmt = (cents) => (cents < 0 ? '-$' : '$') + (Math.abs(cents) / 100).toFixed(2);
    const fit = (value, x, y, width, size = 9) => {
      const text = String(value);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(size);
      while (pdf.getTextWidth(text) > width && size > 4) pdf.setFontSize(--size);
      if (pdf.getTextWidth(text) > width) throw new Error(`Invoice text does not fit: ${text}.`);
      pdf.text(text, x, y);
    };
    const field = (value, x, y, width) => {
      pdf.setFillColor(255, 255, 255);
      pdf.rect(x, y - 3.2, width, 4.1, 'F');
      fit(value, x, y, width, 9);
    };
    field(invoice.guardian || 'Not recorded', 48.5, 95.6, 79);
    field(invoice.name, 44.1, 110.0, 83);
    field(invoice.reference, 163.5, 95.6, 32);
    field(invoice.date, 151.3, 110.0, 44);

    const amountX = 164, amountWidth = 31;
    const rows = [135.8, 141.7, 147.8];
    categories.forEach((name, index) => {
      fit(fmt(invoice.mode === 'new-term' ? invoice.charges[index] : invoice.balances[index].cents), amountX, rows[index], amountWidth);
      fit(invoice.mode === 'new-term' ? `T${invoice.term} ${invoice.year}` : `Balance ${invoice.balanceYear}`, 95, rows[index], 31, 8);
    });
    if (invoice.mode === 'new-term') {
      const outstanding = invoice.balances.reduce((sum, entry) => sum + entry.cents, 0);
      fit(fmt(outstanding), amountX, 159.8, amountWidth);
      fit(`Balances ${invoice.balanceYear}`, 95, 159.8, 31, 7);
      fit('Balance T / F / S:', 27, 165.8, 45, 7);
      fit(fmt(invoice.balances[0].cents), 75, 165.8, 18, 7);
      fit(fmt(invoice.balances[1].cents), 95, 165.8, 31, 7);
      fit(fmt(invoice.balances[2].cents), 129.5, 165.8, 31, 7);
    }
    fit(fmt(invoice.total), amountX, 171.8, amountWidth);
    const missing = categories.filter((name, index) => !invoice.balances[index].known);
    const notes = [];
    if (missing.length) notes.push(`${missing.join(' and ')} balance not recorded; treated as zero.`);
    if (invoice.total < 0) notes.push('Negative total is a credit.');
    if (invoice.mode === 'new-term') notes.push('T / F / S = tuition / French / swimming balances.');
    if (notes.length) fit(notes.join(' '), 25.5, 178.2, 170, 7);
    return pdf;
  }

  function filename(invoice) {
    return `invoice-${String(invoice.admissionNumber).replace(/[^a-z0-9_-]/gi, '_')}-${invoice.reference}.pdf`;
  }

  const api = { prepare, render, filename };
  if (typeof module !== 'undefined') module.exports = api;
  else root.JCMInvoice = api;
})(typeof window !== 'undefined' ? window : globalThis);
