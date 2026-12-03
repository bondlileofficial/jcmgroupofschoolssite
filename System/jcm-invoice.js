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
      if (details.registration && (!/^\d{4}$/.test(String(details.registrationYear)) || Number(details.registrationYear) < 1900 || ![1, 2, 3].includes(Number(details.registrationTerm)))) {
        throw new Error(`Select the registration term and year for ${student.name}.`);
      }
      const registration = details.registration ? 2000 : 0;
      return {
        name: student.name, guardian: student.guardian || '', grade: student.grade || '',
        studentId: student.id, admissionNumber: student.admissionNumber || student.id,
        date: options.date, year: Number(options.year), term: Number(options.term),
        balanceYear: options.balanceYear, mode: options.mode, charges, balances, periods, registration,
        registrationPeriod: registration ? `T${details.registrationTerm} ${details.registrationYear}` : '',
        total: balances.reduce((sum, entry) => sum + entry.cents, registration) + charges.reduce((sum, entry) => sum + entry, 0)
      };
    });
  }

  function reference(number) {
    if (!Number.isSafeInteger(number) || number < 1) throw new Error('Invalid invoice number returned by the database.');
    return `jcm-2027/${String(number).padStart(3, '0')}`;
  }

  function render(jsPDF, invoice, template) {
    if (!jsPDF) throw new Error('The PDF library could not be loaded.');
    if (!template) throw new Error('The invoice template has not loaded.');
    if (!invoice.reference) throw new Error('An invoice number is required.');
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
      fit(value, x, y, width);
    };
    field(invoice.guardian || 'Not recorded', 48.5, 95.6, 79);
    field(invoice.name, 44.1, 110.0, 83);
    field(invoice.reference, 151.5, 95.6, 42);
    field(invoice.date, 138.3, 110.0, 55);

    const periodX = 97, amountX = 147;
    fit(invoice.registrationPeriod || 'N/A', periodX, 130.4, 45, 8);
    fit(invoice.registration ? fmt(invoice.registration) : 'N/A', amountX, 130.4, 42);
    categories.forEach((name, index) => {
      const y = [136.5, 142.6, 148.8][index];
      fit(invoice.mode === 'new-term' ? `T${invoice.term} ${invoice.year}` : 'N/A', periodX, y, 45, 8);
      fit(invoice.mode === 'new-term' ? fmt(invoice.charges[index]) : 'N/A', amountX, y, 42);
    });
    fit('N/A', periodX, 155, 45, 8);
    fit('N/A', amountX, 155, 42);
    const outstanding = invoice.balances.reduce((sum, entry) => sum + entry.cents, 0);
    const descriptions = categories.map((name, index) => invoice.balances[index].cents
      ? `${name === 'Tuition' ? 'Fees' : name}: ${invoice.periods[index]}` : '').filter(Boolean);
    if (descriptions.length) {
      pdf.setFillColor(255, 255, 255);
      pdf.rect(95.5, 163.5, 48.5, 0.8, 'F');
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7);
      const lines = pdf.splitTextToSize(descriptions.join('; '), 46);
      if (lines.length > 4) throw new Error(`Outstanding periods for ${invoice.name} do not fit. Shorten the term descriptions.`);
      pdf.text(lines, periodX, 160.7, { lineHeightFactor: 1.05 });
    } else fit('N/A', periodX, 161, 45, 8);
    fit(descriptions.length ? fmt(outstanding) : 'N/A', amountX, 161, 42);
    fit(fmt(invoice.total), amountX, 173.5, 42);
    const missing = categories.filter((name, index) => !invoice.balances[index].known);
    const notes = [];
    if (missing.length) notes.push(`${missing.join(' and ')} balance not recorded; treated as zero.`);
    if (invoice.balances.some((entry) => entry.cents < 0)) notes.push('Negative balances are credits.');
    if (notes.length) fit(notes.join(' '), 25.5, 282, 170, 7);
    return pdf;
  }

  function filename(invoice) {
    return `invoice-${String(invoice.admissionNumber).replace(/[^a-z0-9_-]/gi, '_')}-${invoice.reference.replace(/[^a-z0-9_-]/gi, '_')}.pdf`;
  }

  const api = { prepare, reference, render, filename };
  if (typeof module !== 'undefined') module.exports = api;
  else root.JCMInvoice = api;
})(typeof window !== 'undefined' ? window : globalThis);
