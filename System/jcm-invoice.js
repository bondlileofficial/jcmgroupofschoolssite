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

  function render(jsPDF, invoice, logo) {
    if (!jsPDF) throw new Error('The PDF library could not be loaded.');
    const pdf = new jsPDF();
    if (logo) pdf.addImage(logo, 'PNG', 155, 10, 36, 36);
    const fmt = (cents) => (cents < 0 ? '-$' : '$') + (Math.abs(cents) / 100).toFixed(2);
    let y = 18;
    const line = (text, size = 10, bold = false) => {
      pdf.setFont('helvetica', bold ? 'bold' : 'normal');
      pdf.setFontSize(size);
      const lines = pdf.splitTextToSize(String(text), 175);
      const height = lines.length * (size * 0.5 + 2);
      if (y + height > 275) { pdf.addPage(); y = 20; }
      pdf.text(lines, 18, y);
      y += height;
    };
    line('JCM PRIMARY SCHOOL', 18, true);
    line('INVOICE', 16, true);
    line('Phone: +263775884500 / +263772462738');
    line('536 MBUNDANE, Mguza, Bulawayo');
    y += 3;
    line(`Invoice to: ${invoice.guardian || 'Not recorded'}`);
    line(`Learner: ${invoice.name} | ${invoice.grade || 'Grade not recorded'}`);
    line(`Admission number: ${invoice.admissionNumber}`);
    line(`Invoice reference: ${invoice.reference}`);
    line(`Date: ${invoice.date} | Term ${invoice.term}, ${invoice.year}`);
    line(invoice.mode === 'new-term' ? 'New-term charges plus existing balances' : 'Existing balances only', 10, true);
    y += 3;
    line(`Existing balances (${invoice.balanceYear})`, 11, true);
    categories.forEach((name, index) => line(`${name}: ${fmt(invoice.balances[index].cents)}${invoice.balances[index].known ? '' : ' (not recorded; treated as zero)'}`));
    if (invoice.mode === 'new-term') {
      y += 2;
      line(`New charges - Term ${invoice.term}, ${invoice.year}`, 11, true);
      categories.forEach((name, index) => line(`${name}: ${fmt(invoice.charges[index])}`));
    }
    y += 2;
    line(`Total: ${fmt(invoice.total)}${invoice.total < 0 ? ' (credit)' : ''}`, 13, true);
    y += 4;
    line('Payment Details', 11, true);
    line('Account Name: Growly Construction (Pvt Ltd) Trading as JCM Primary School');
    line('BANK: NBS | ACCOUNT NUMBER: 3251-012043-451 | GWERU BRANCH');
    y += 4;
    line('Should you have any questions regarding this invoice, please contact the school. Thank you.');
    line('PRINCIPAL', 10, true);
    return pdf;
  }

  function filename(invoice) {
    return `invoice-${String(invoice.admissionNumber).replace(/[^a-z0-9_-]/gi, '_')}-${invoice.reference}.pdf`;
  }

  const api = { prepare, render, filename };
  if (typeof module !== 'undefined') module.exports = api;
  else root.JCMInvoice = api;
})(typeof window !== 'undefined' ? window : globalThis);
