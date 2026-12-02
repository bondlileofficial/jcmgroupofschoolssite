(function (root) {
  const normalize = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const surname = (student) => student.surname || String(student.name || '').trim().split(/\s+/).pop() || '';
  const forenames = (student) => student.forenames || String(student.name || '').trim().split(/\s+/).slice(0, -1).join(' ');
  const fullName = (student) => normalize(student.forenames && student.surname ? `${student.forenames} ${student.surname}` : student.name);

  function preview(rows, students, grades) {
    const counts = new Map();
    rows.forEach((row) => {
      const key = normalize(`${row.forenames} ${row.surname}`);
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    return rows.map((row) => {
      const first = normalize(row.forenames), last = normalize(row.surname);
      const key = normalize(`${row.forenames} ${row.surname}`);
      const grade = grades.find((value) => normalize(value) === normalize(row.grade));
      const possible = students.filter((s) => {
        const existingFirst = normalize(forenames(s));
        return fullName(s) === key || (normalize(surname(s)) === last && first && existingFirst
          && (first.startsWith(existingFirst) || existingFirst.startsWith(first)));
      });
      const similarRows = rows.filter((other) => {
        if (other === row || normalize(other.surname) !== last) return false;
        const otherFirst = normalize(other.forenames);
        return first && otherFirst && (first.startsWith(otherFirst) || otherFirst.startsWith(first));
      });
      let reason = '';
      if (!first || !last) reason = 'Incomplete learner name';
      else if (!grade) reason = 'Unknown or missing grade';
      else if (counts.get(key) > 1) reason = 'Duplicate name in workbook';
      else if (similarRows.length) reason = 'Possible duplicate name in workbook';
      else if (possible.length) reason = 'Already exists or possible duplicate';
      return { row, grade, reason };
    });
  }

  function importStudents(db, items, nextId) {
    const students = db.students.slice();
    items.filter((item) => !item.reason).forEach(({ row, grade }) => {
      const id = nextId(students);
      students.push({
        id, name: `${row.forenames.trim()} ${row.surname.trim()}`, forenames: row.forenames.trim(),
        surname: row.surname.trim(), grade, campus: 'primary', gender: '', dob: '',
        guardian: '', phone: '', address: '', enrolled: '', status: 'Active',
      });
    });
    return { ...db, students };
  }

  function filterSort(students, options, gradeOrder, balance) {
    const query = normalize(options.query);
    const compareText = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base', numeric: true });
    const gradeRank = (s) => {
      const index = gradeOrder.findIndex((g) => normalize(g) === normalize(s.grade));
      return index < 0 ? gradeOrder.length : index;
    };
    const sexRank = (s) => normalize(s.gender) === 'female' ? 0 : normalize(s.gender) === 'male' ? 1 : 2;
    const byName = (a, b) => compareText(surname(a), surname(b)) || compareText(forenames(a), forenames(b)) || compareText(a.id, b.id);
    const filtered = students.filter((s) => {
      if (options.grade && s.grade !== options.grade || options.status && s.status !== options.status) return false;
      if (options.owing === 'owing' && !(balance(s) > 0) || options.owing === 'clear' && balance(s) > 0) return false;
      if (!query) return true;
      const fields = {
        name: forenames(s), surname: surname(s), parent: s.guardian, phone: s.phone,
        all: [s.name, s.forenames, s.surname, s.guardian, s.phone, s.id, s.admissionNumber].join(' ')
      };
      return normalize(fields[options.field] || '').includes(query);
    });
    return filtered.sort((a, b) => {
      if (options.sort === 'name') return compareText(a.name, b.name) || byName(a, b);
      if (options.sort === 'surname') return byName(a, b);
      if (options.sort === 'owing') return balance(b) - balance(a) || byName(a, b);
      return gradeRank(a) - gradeRank(b) || compareText(a.grade, b.grade) || sexRank(a) - sexRank(b) || byName(a, b);
    });
  }
  const api = { preview, importStudents, filterSort };
  if (typeof module !== 'undefined') module.exports = api;
  else root.JCMStudentTools = api;
})(typeof window !== 'undefined' ? window : globalThis);
