// A leading quote stops spreadsheet apps from running customer text as a formula.
const cell = (value) => {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};

module.exports = (rows) => rows.map((row) => row.map(cell).join(",")).join("\r\n");
