(function (root) {
  const normalize = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const nameOf = (student) => normalize(student.forenames && student.surname
    ? `${student.forenames} ${student.surname}` : student.name);
  const workbookName = (row) => normalize(`${row.forenames} ${row.surname}`);
  const termTotals = (payments, studentId, year) => [1, 2, 3].map((term) => payments
    .filter((payment) => payment.studentId === studentId && Number(payment.year) === year && Number(payment.term) === term)
    .reduce((sum, payment) => sum + Number(payment.amount || 0), 0));
  const activityTotal = (activities, studentId, type, year) => activities
    .filter((activity) => activity.studentId === studentId && activity.type === type && String(activity.date || '').slice(0, 4) === String(year))
    .reduce((sum, activity) => sum + Number(activity.amount || 0), 0);

  function preview(rows, students) {
    const sheetCounts = new Map();
    const studentMap = new Map();
    rows.forEach((row) => {
      const name = workbookName(row);
      sheetCounts.set(name, (sheetCounts.get(name) || 0) + 1);
    });
    students.forEach((student) => {
      const name = nameOf(student);
      if (!studentMap.has(name)) studentMap.set(name, []);
      studentMap.get(name).push(student);
    });
    return rows.map((row) => {
      const name = workbookName(row);
      const matches = studentMap.get(name) || [];
      let reason = '';
      if (!row.forenames || !row.surname) reason = 'Incomplete learner name';
      else if (sheetCounts.get(name) !== 1) reason = 'Duplicate name in workbook';
      else if (matches.length !== 1) reason = matches.length ? 'Duplicate name in dashboard' : 'Learner not found in dashboard';
      const warnings = [];
      if (!row.fees) warnings.push('Fees missing or inconsistent');
      if (!row.french) warnings.push('French missing or inconsistent');
      if (!row.swimming) warnings.push('Swimming missing or inconsistent');
      return { row, student: reason ? null : matches[0], reason, warnings };
    });
  }

  function apply(db, items, year, syncedAt) {
    const summaries = { ...(db.workbookSummaries || {}) };
    items.forEach(({ row, student, reason }) => {
      if (reason || !student) return;
      const old = summaries[student.id]?.year === year ? summaries[student.id] : {};
      const next = { ...old, year };
      if (row.fees) next.fees = { ...row.fees, baseline: termTotals(db.payments, student.id, year), syncedAt };
      if (row.french) next.French = { ...row.french, baseline: activityTotal(db.activities || [], student.id, 'French', year), syncedAt };
      if (row.swimming) next.Swimming = { ...row.swimming, baseline: activityTotal(db.activities || [], student.id, 'Swimming', year), syncedAt };
      if (row.fees || row.french || row.swimming) summaries[student.id] = next;
    });
    return { ...db, workbookSummaries: summaries };
  }
  const api = { preview, apply, termTotals, activityTotal };
  if (typeof module !== 'undefined') module.exports = api;
  else root.JCMWorkbookSync = api;
})(typeof window !== 'undefined' ? window : globalThis);
