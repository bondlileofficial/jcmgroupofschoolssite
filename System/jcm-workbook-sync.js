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
  const activityTermTotals = (activities, studentId, type, year) => [1, 2, 3].map((term) => activities
    .filter((activity) => {
      const date = String(activity.date || '');
      const month = Number(date.slice(5, 7));
      return activity.studentId === studentId && activity.type === type && date.slice(0, 4) === String(year)
        && month >= 1 && month <= 12 && Math.ceil(month / 4) === term;
    })
    .reduce((sum, activity) => sum + Number(activity.amount || 0), 0));

  function activityBalance(db, studentId, type, year) {
    const rows = (db.activities || []).filter((entry) => entry.studentId === studentId && entry.type === type);
    const snapshot = db.workbookSummaries?.[studentId]?.year === year ? db.workbookSummaries[studentId][type] : null;
    const localTotal = rows.reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
    const yearTotal = activityTotal(rows, studentId, type, year);
    if (snapshot?.balance != null) return { known: true, amount: snapshot.balance - (yearTotal - (snapshot.balanceBaseline ?? snapshot.baseline ?? yearTotal)) };
    if (rows[0]?.fee != null) return { known: true, amount: Number(rows[0].fee) - localTotal };
    return { known: false, amount: 0 };
  }

  function preview(rows, students, mappings = {}) {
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
    const items = rows.map((row) => {
      const name = workbookName(row);
      const matches = studentMap.get(name) || [];
      const manual = Object.prototype.hasOwnProperty.call(mappings, name);
      const mapped = manual ? students.filter((student) => student.id === mappings[name]) : [];
      let reason = '';
      if (!row.forenames || !row.surname) reason = 'Incomplete learner name';
      else if (sheetCounts.get(name) !== 1) reason = 'Duplicate name in workbook';
      else if (manual && mapped.length !== 1) reason = 'Saved match no longer exists; choose a learner again';
      else if (manual) reason = '';
      else if (matches.length !== 1) reason = matches.length ? 'Duplicate name in dashboard' : 'Learner not found in dashboard';
      const warnings = [];
      [['Fees', row.fees], ['French', row.french], ['Swimming', row.swimming]].forEach(([label, values]) => {
        if (!values) warnings.push(`${label} unavailable`);
        else {
          if (values.charge === null) warnings.push(`${label} charge unavailable or suspicious`);
          if (values.payments === null) warnings.push(`${label} paid totals unavailable`);
          if (values.balance === null) warnings.push(`${label} owing unavailable or suspicious`);
          if (values.balanceCalculated) warnings.push(`${label} owing calculated from workbook formula`);
        }
      });
      return { row, student: reason ? null : manual ? mapped[0] : matches[0], reason, warnings, manual, key: name };
    });
    const claims = new Map();
    items.forEach((item) => {
      if (item.student) claims.set(item.student.id, (claims.get(item.student.id) || 0) + 1);
    });
    items.forEach((item) => {
      if (item.student && claims.get(item.student.id) > 1) {
        item.student = null;
        item.reason = 'Dashboard learner matched by multiple workbook rows; resolve the conflict';
      }
    });
    return items;
  }

  function apply(db, items, year, syncedAt) {
    const summaries = { ...(db.workbookSummaries || {}) };
    items.forEach(({ row, student, reason }) => {
      if (reason || !student) return;
      const old = summaries[student.id]?.year === year ? summaries[student.id] : {};
      const next = { ...old, year };
      const merge = (previous, values, baseline) => {
        if (!values) return previous;
        const result = { ...(previous || {}) };
        if (values.charge !== null) result.charge = values.charge;
        if (values.payments !== null) {
          result.payments = values.payments;
          result.baseline = baseline;
        }
        if (values.balance !== null) {
          result.balance = values.balance;
          result.balanceBaseline = baseline;
        } else if (previous && previous.balanceBaseline === undefined && previous.balance !== undefined) {
          result.balanceBaseline = previous.baseline;
        }
        result.syncedAt = syncedAt;
        return result;
      };
      if (row.fees) next.fees = merge(old.fees, row.fees, termTotals(db.payments, student.id, year));
      if (row.french) {
        next.French = merge(old.French, row.french, activityTotal(db.activities || [], student.id, 'French', year));
        if (row.french.payments) next.French.termBaseline = activityTermTotals(db.activities || [], student.id, 'French', year);
      }
      if (row.swimming) {
        next.Swimming = merge(old.Swimming, row.swimming, activityTotal(db.activities || [], student.id, 'Swimming', year));
        if (row.swimming.payments) next.Swimming.termBaseline = activityTermTotals(db.activities || [], student.id, 'Swimming', year);
      }
      if (row.fees || row.french || row.swimming) summaries[student.id] = next;
    });
    return { ...db, workbookSummaries: summaries };
  }
  const api = { preview, apply, termTotals, activityTotal, activityTermTotals, activityBalance };
  if (typeof module !== 'undefined') module.exports = api;
  else root.JCMWorkbookSync = api;
})(typeof window !== 'undefined' ? window : globalThis);
