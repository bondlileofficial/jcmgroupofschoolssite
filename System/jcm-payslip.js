(function (root) {
  function snapshot(staff, schoolName) {
    if (!Array.isArray(staff) || !staff.length) throw new Error('No active staff to include in payroll.');
    return staff.map((person) => {
      const salary = Number(person.salary);
      if (!person.id || !person.name || !Number.isFinite(salary) || salary <= 0) {
        throw new Error(`Invalid salary or staff details for ${person.name || 'a staff member'}.`);
      }
      return {
        staffId: person.id, name: person.name, role: person.role || '', campus: person.campus || '',
        salary, schoolName: schoolName || 'JCM Group of Schools'
      };
    });
  }

  function download(jsPDF, payroll, staff, campusName) {
    if (!jsPDF) throw new Error('The PDF library could not be loaded. Check your connection and try again.');
    if (!payroll || !Array.isArray(payroll.entries) || !payroll.entries.includes(staff)) {
      throw new Error('No saved payslip is available for this payroll.');
    }
    if (!Number.isFinite(staff.salary) || staff.salary <= 0) throw new Error('The saved salary is invalid.');
    const pdf = new jsPDF();
    const rows = [
      ['Payroll month', payroll.month],
      ['Payroll recorded', payroll.date],
      ['Staff member', staff.name],
      ['Staff ID', staff.staffId],
      ['Job title', staff.role || 'Not recorded'],
      ['Campus', campusName(staff.campus)],
      ['Recorded monthly salary (USD)', `$${staff.salary.toFixed(2)}`],
    ];
    pdf.setFontSize(19);
    pdf.text(String(staff.schoolName || 'JCM Group of Schools'), 20, 25, { maxWidth: 170 });
    pdf.setFontSize(15);
    pdf.text('Payroll payslip', 20, 40);
    pdf.setFontSize(11);
    let y = 55;
    rows.forEach(([label, value]) => {
      pdf.setFont('helvetica', 'bold');
      pdf.text(label, 20, y);
      pdf.setFont('helvetica', 'normal');
      const lines = pdf.splitTextToSize(String(value || 'Not recorded'), 100);
      pdf.text(lines, 90, y);
      y += Math.max(12, lines.length * 6);
    });
    pdf.setFontSize(9);
    pdf.text(pdf.splitTextToSize('This slip shows the salary recorded when payroll was run. Deductions, allowances and net pay are not recorded by this system.', 170), 20, y + 8);
    const safeId = String(staff.staffId).replace(/[^a-z0-9_-]/gi, '_');
    const safeMonth = String(payroll.month).replace(/[^a-z0-9_-]/gi, '_');
    pdf.save(`payslip-${safeId}-${safeMonth}.pdf`);
  }

  const api = { snapshot, download };
  if (typeof module !== 'undefined') module.exports = api;
  else root.JCMPayslip = api;
})(typeof window !== 'undefined' ? window : globalThis);
